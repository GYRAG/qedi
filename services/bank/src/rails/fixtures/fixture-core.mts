// FIXTURE: stand-in for the bank's authorization core (owner B / Gari), which is not on main yet.
//
// Supplies, as plain code on the same SQLite connection as the engine:
//   - one rule per customer: per-order limit, optional total budget, "ask" or "decline";
//   - one agent key per rule, with revoke;
//   - request_payment's decision for a shop-signed cart: signature, structure, exact total
//     (goods + delivery fee recomputed from the items), expiry, delivery address, single use,
//     idempotency, allowed shop, per-order limit, total budget;
//   - the budget reservation, in the same transaction as the decision;
//   - a one-time exception bound to customer, cart hash and amount;
//   - an analyst's refund confirmation, single use, bound to payment and amount;
//   - the PaymentAuthority port the engine calls (authority.mts);
//   - an unsigned receipt row per confirmed state change.
// Real: services/bank (keys, rules, budgets and ledger, payment checks, approvals, disputes,
// signed receipts, audit log) behind the bank MCP tools and /api routes in AGENTS.md section 5.
// Not supplied: agent authentication and the agent's signature on the payment request,
// passkeys, categories, period and category budgets, task caps, the shop-data filter,
// disputes, receipt signatures and Solana seals. The "analyst" and the "customer" here are
// function arguments, not authenticated people.
import type { KeyObject } from "node:crypto";
import type { HoldGrant, OperationEvent, PaymentAuthority, Refusal } from "../authority.mts";
import { EngineError } from "../payment-engine.mts";
import type { Action, Command, PaymentEngine, PaymentView, RailEvent, Store } from "../payment-engine.mts";
import { hashOf, newId, verify } from "./fixture-shared.mts";
import type { Cart, CartItem, Signed } from "./fixture-shared.mts";

export interface Decision {
  payment_id: string;
  status: "approved" | "pending_approval" | "declined" | "unknown";
  reasons: string[];
  approval_id?: string;
}

export interface PaymentRequestInput {
  cart: Signed<Cart>;
  idempotency_key: string;
  /** FIXTURE: passed in directly. Real: resolved from the agent's `Bearer agk_…` secret and signature. */
  key_id: string;
}

export interface OrderView {
  payment_id: string;
  order: {
    cart_id: string | null; cart_hash: string | null; merchant_id: string | null;
    items: CartItem[];                      // names are untrusted shop text: render as text only
    goods_total_tetri: number | null; delivery_fee_tetri: number | null; total_tetri: number | null;
    currency: "GEL";
  };
  rule: { per_order_max_tetri: number; over_limit: "ask" | "decline"; total_budget_tetri: number | null; budget_counted_tetri: number };
  decision: { status: Decision["status"]; reasons: string[]; reason_text: { en: string; ka: string }; approval_id: string | null };
  /** null: nothing about this order was ever sent to the payment provider. */
  payment: PaymentView | null;
  receipts: { id: string; seq: number; state: string; amount_tetri: number; refunded_tetri: number; provider_payment_ref: string | null; at: string }[];
  events: RailEvent[];
}

type Row = Record<string, unknown>;
// "submitting" is not here: until the provider's record confirms the hold, the answer is "unknown".
const APPROVED_STATES = new Set(["reserved", "held", "captured", "released", "refunded"]);

export class FixtureCore implements PaymentAuthority {
  private db: Store;
  private shopKeys: Record<string, KeyObject>;
  private now: () => Date;

  constructor(db: Store, shopKeys: Record<string, KeyObject>, now: () => Date = () => new Date()) {
    this.db = db;
    this.shopKeys = shopKeys;
    this.now = now;
    db.exec(`
      CREATE TABLE IF NOT EXISTS fx_rules (
        id TEXT PRIMARY KEY, customer TEXT NOT NULL, per_order_max INTEGER NOT NULL, total_budget INTEGER,
        over_limit TEXT NOT NULL, shops TEXT NOT NULL, delivery_ref TEXT NOT NULL, expires_at TEXT NOT NULL,
        rec_id TEXT NOT NULL, masked TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS fx_keys (id TEXT PRIMARY KEY, rule TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fx_orders (
        payment_id TEXT PRIMARY KEY, key_id TEXT NOT NULL, customer TEXT, idem_key TEXT NOT NULL UNIQUE,
        request_hash TEXT NOT NULL, cart_id TEXT, cart_hash TEXT, shop TEXT, cart_json TEXT,
        goods INTEGER, fees INTEGER, total INTEGER, cart_expires_at TEXT,
        status TEXT NOT NULL, reasons TEXT NOT NULL, approval_id TEXT UNIQUE,
        reserved INTEGER NOT NULL DEFAULT 0, was_reserved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS fx_refund_confirmations (
        id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, amount INTEGER NOT NULL, analyst TEXT NOT NULL,
        operation_id TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS fx_receipts (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, payment_id TEXT NOT NULL, cart_hash TEXT,
        amount INTEGER NOT NULL, refunded INTEGER NOT NULL, state TEXT NOT NULL, provider_ref TEXT, at TEXT NOT NULL
      );
    `);
  }

  // ---------------------------------------------------------------- setup (the customer app's part)

  createRule(input: {
    customer_id: string; per_order_max_tetri: number; total_budget_tetri?: number; over_limit: "ask" | "decline";
    shops: string[]; delivery_ref: string; funding: { rec_id: string; masked: string }; expires_at?: string;
  }): { rule_id: string; key_id: string } {
    const rule_id = newId("rule"), key_id = newId("key");
    const expires = input.expires_at ?? new Date(this.now().getTime() + 30 * 24 * 3600_000).toISOString();
    this.db.prepare("INSERT INTO fx_rules VALUES (?,?,?,?,?,?,?,?,?,?)").run(rule_id, input.customer_id,
      input.per_order_max_tetri, input.total_budget_tetri ?? null, input.over_limit, JSON.stringify(input.shops),
      input.delivery_ref, expires, input.funding.rec_id, input.funding.masked);
    this.db.prepare("INSERT INTO fx_keys VALUES (?,?, 'active')").run(key_id, rule_id);
    return { rule_id, key_id };
  }

  revokeKey(key_id: string): void {
    this.db.prepare("UPDATE fx_keys SET status='revoked' WHERE id=?").run(key_id);
  }

  // ---------------------------------------------------------------- the decision

  /** Checks one cart and, when it passes, reserves the budget in the same transaction. */
  decide(input: PaymentRequestInput): Decision {
    return this.tx(() => {
      const request_hash = hashOf({ cart: input.cart, key_id: input.key_id });
      const earlier = this.db.prepare("SELECT * FROM fx_orders WHERE idem_key=?").get(input.idempotency_key);
      if (earlier) {
        return earlier.request_hash === request_hash ? decisionOf(earlier)
          : { payment_id: newId("pay"), status: "declined", reasons: ["IDEMPOTENCY_CONFLICT"] };
      }
      const payment_id = newId("pay");
      const at = this.now();
      const cart = input.cart?.payload as Cart | undefined;
      const key = this.db.prepare("SELECT * FROM fx_keys WHERE id=?").get(input.key_id);
      const rule = key ? this.db.prepare("SELECT * FROM fx_rules WHERE id=?").get(String(key.rule)) : undefined;

      const hard: string[] = [];
      if (!key || !rule) hard.push("KEY_UNKNOWN");
      else if (key.status !== "active") hard.push("KEY_REVOKED");
      else if (Date.parse(String(rule.expires_at)) <= at.getTime()) hard.push("KEY_EXPIRED");

      const shopKey = cart && typeof cart.shop_id === "string" ? this.shopKeys[cart.shop_id] : undefined;
      const signed = !!cart && !!shopKey && input.cart.signer === cart.shop_id && verify(input.cart, "qedi/cart/v1", shopKey);
      if (!signed) hard.push("BAD_CART_SIGNATURE");
      const wellFormed = signed && validCart(cart!);
      if (signed && !wellFormed) hard.push("INVALID_CART");

      // The amounts are recomputed from the items. Nothing the shop wrote as text is read.
      const goods = wellFormed ? cart!.items.reduce((sum, item) => sum + item.qty * item.unit_price_tetri, 0) : null;
      const fees = wellFormed ? cart!.fees_tetri : null;
      const total = goods === null || fees === null ? null : goods + fees;
      const cart_hash = wellFormed ? hashOf(cart) : null;
      if (wellFormed) {
        if (cart!.total_tetri !== total) hard.push("AMOUNT_MISMATCH");
        if (Date.parse(cart!.expires_at) <= at.getTime()) hard.push("CART_EXPIRED");
        if (rule && cart!.delivery_ref !== rule.delivery_ref) hard.push("DELIVERY_MISMATCH");
        if (this.db.prepare("SELECT 1 FROM fx_orders WHERE (cart_id=? OR cart_hash=?) AND was_reserved=1").get(cart!.id, cart_hash))
          hard.push("CART_ALREADY_USED");
      }

      const flexible: string[] = [];
      if (!hard.length && rule && total !== null) {
        if (!(JSON.parse(String(rule.shops)) as string[]).includes(cart!.shop_id)) flexible.push("SHOP_NOT_ALLOWED");
        if (total > Number(rule.per_order_max)) flexible.push("OVER_PER_ORDER");
        if (rule.total_budget !== null && this.counted(input.key_id) + total > Number(rule.total_budget))
          flexible.push("OVER_TOTAL_BUDGET");
      }

      let status = "reserved", reasons: string[] = [], approval_id: string | null = null;
      if (hard.length) { status = "declined"; reasons = hard; }
      else if (flexible.length) {
        const pending = this.db.prepare("SELECT 1 FROM fx_orders WHERE key_id=? AND status='pending_approval'").get(input.key_id);
        if (rule!.over_limit === "ask" && !pending) { status = "pending_approval"; reasons = flexible; approval_id = newId("appr"); }
        else { status = "declined"; reasons = rule!.over_limit === "ask" ? ["APPROVAL_PENDING"] : flexible; }
      }
      const reserved = status === "reserved" ? total! : 0;
      this.db.prepare(`INSERT INTO fx_orders (payment_id, key_id, customer, idem_key, request_hash, cart_id, cart_hash, shop,
        cart_json, goods, fees, total, cart_expires_at, status, reasons, approval_id, reserved, was_reserved, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(payment_id, input.key_id, rule ? String(rule.customer) : null,
        input.idempotency_key, request_hash, wellFormed ? cart!.id : null, cart_hash, wellFormed ? cart!.shop_id : null,
        wellFormed ? JSON.stringify(cart) : null, goods, fees, total, wellFormed ? cart!.expires_at : null,
        status, JSON.stringify(reasons), approval_id, reserved, reserved > 0 ? 1 : 0, at.toISOString());
      return decisionOf(this.order(payment_id)!);
    });
  }

  /**
   * The customer allows this one cart. FIXTURE: `customer_id` is an argument; the real core
   * verifies a passkey assertion over { cart_hash, rule_hash, key_id, amount_tetri, expires_at }.
   * The exception is the pending order row itself: one customer, one cart hash, one amount, one use.
   */
  approve(approval_id: string, customer_id: string): Decision {
    return this.tx(() => {
      const order = this.db.prepare("SELECT * FROM fx_orders WHERE approval_id=?").get(approval_id);
      if (!order || order.status !== "pending_approval" || order.customer !== customer_id)
        throw new Error("APPROVAL_NOT_FOUND");
      const key = this.db.prepare("SELECT * FROM fx_keys WHERE id=?").get(String(order.key_id))!;
      const at = this.now().getTime();
      const hard: string[] = [];
      if (key.status !== "active") hard.push("KEY_REVOKED");
      if (Date.parse(String(order.cart_expires_at)) <= at) hard.push("CART_EXPIRED");
      if (this.db.prepare("SELECT 1 FROM fx_orders WHERE (cart_id=? OR cart_hash=?) AND was_reserved=1")
        .get(String(order.cart_id), String(order.cart_hash))) hard.push("CART_ALREADY_USED");
      if (hard.length)
        this.db.prepare("UPDATE fx_orders SET status='declined', reasons=? WHERE payment_id=?").run(JSON.stringify(hard), String(order.payment_id));
      else
        this.db.prepare("UPDATE fx_orders SET status='reserved', reasons='[]', reserved=total, was_reserved=1 WHERE payment_id=?")
          .run(String(order.payment_id));
      return decisionOf(this.order(String(order.payment_id))!);
    });
  }

  /**
   * An analyst confirms a refund of one amount on one payment. FIXTURE: `analyst_id` is an
   * argument. Real: POST /api/disputes/:id/confirm by a signed-in analyst; a dispute agent's
   * recommendation never reaches this by itself.
   */
  confirmRefund(input: { payment_id: string; amount_tetri: number; analyst_id: string }): string {
    const id = newId("disp");
    this.db.prepare("INSERT INTO fx_refund_confirmations (id, payment_id, amount, analyst, created_at) VALUES (?,?,?,?,?)")
      .run(id, input.payment_id, input.amount_tetri, input.analyst_id, this.now().toISOString());
    return id;
  }

  // ---------------------------------------------------------------- PaymentAuthority (inside the engine's transaction)

  claimHold(query: { paymentId: string; operationId: string; now: string }): { ok: true; grant: HoldGrant } | Refusal {
    const order = this.order(query.paymentId);
    if (!order || order.status !== "reserved") return { ok: false, reasons: ["NO_AUTHORIZATION"] };
    const key = this.db.prepare("SELECT * FROM fx_keys WHERE id=?").get(String(order.key_id))!;
    const rule = this.db.prepare("SELECT * FROM fx_rules WHERE id=?").get(String(key.rule))!;
    const at = Date.parse(query.now);
    const stop = key.status !== "active" ? "KEY_REVOKED"
      : Date.parse(String(rule.expires_at)) <= at ? "KEY_EXPIRED"
      : Date.parse(String(order.cart_expires_at)) <= at ? "CART_EXPIRED" : null;
    if (stop) {
      // The reservation is given back here, before anything was sent.
      this.db.prepare("UPDATE fx_orders SET status='declined', reasons=?, reserved=0 WHERE payment_id=?")
        .run(JSON.stringify([stop]), query.paymentId);
      return { ok: false, reasons: [stop] };
    }
    this.db.prepare("UPDATE fx_orders SET status='submitting' WHERE payment_id=?").run(query.paymentId);
    return {
      ok: true,
      grant: {
        paymentId: query.paymentId, customerId: String(order.customer), keyId: String(order.key_id),
        cartId: String(order.cart_id), cartHash: String(order.cart_hash), merchantId: String(order.shop),
        currency: "GEL", amountTetri: Number(order.total), expiresAt: String(order.cart_expires_at),
        ...(order.approval_id === null ? {} : { approvalId: String(order.approval_id) }),
        fundingRef: String(rule.rec_id),
      },
    };
  }

  claimFollowUp(query: { action: "capture" | "release" | "refund"; paymentId: string; operationId: string; amountTetri: number; now: string }): { ok: true } | Refusal {
    const order = this.order(query.paymentId);
    if (!order) return { ok: false, reasons: ["NO_AUTHORIZATION"] };
    if (query.action !== "refund") {
      // FIXTURE: any held order may be captured or released. Real: a delivery event or the
      // customer's cancel, checked by the core.
      return order.status === "held" ? { ok: true } : { ok: false, reasons: ["NO_AUTHORIZATION"] };
    }
    const confirmation = this.db.prepare(
      "SELECT id FROM fx_refund_confirmations WHERE payment_id=? AND amount=? AND operation_id IS NULL ORDER BY rowid LIMIT 1")
      .get(query.paymentId, query.amountTetri);
    if (!confirmation) return { ok: false, reasons: ["REFUND_NOT_CONFIRMED"] };
    this.db.prepare("UPDATE fx_refund_confirmations SET operation_id=? WHERE id=?").run(query.operationId, String(confirmation.id));
    return { ok: true };
  }

  onOperation(event: OperationEvent): void {
    const order = this.order(event.paymentId);
    if (!order) return;
    let status = String(order.status), reserved = Number(order.reserved), reasons = String(order.reasons);
    if (event.action === "hold") {
      if (event.status === "accepted") status = "held";
      if (event.status === "unknown") status = "unknown";             // the reservation stays counted
      if (event.status === "declined") { status = "declined"; reserved = 0; reasons = JSON.stringify(["PAYMENT_DECLINED"]); }
    } else if (event.status === "accepted") {
      if (event.action === "capture") { status = "captured"; reserved = event.capturedTetri; }
      if (event.action === "release") { status = "released"; reserved = 0; }
      if (event.action === "refund") { status = "refunded"; reserved = event.capturedTetri - event.refundedTetri; }
    }
    this.db.prepare("UPDATE fx_orders SET status=?, reserved=?, reasons=? WHERE payment_id=?").run(status, reserved, reasons, event.paymentId);
    if (event.status === "accepted" || (event.action === "hold" && event.status === "declined")) {
      // FIXTURE: unsigned. Real: Signed<Receipt> by the bank key, later sealed on Solana devnet.
      this.db.prepare("INSERT INTO fx_receipts (id, payment_id, cart_hash, amount, refunded, state, provider_ref, at) VALUES (?,?,?,?,?,?,?,?)")
        .run(newId("rcpt"), event.paymentId, order.cart_hash === null ? null : String(order.cart_hash), Number(order.total),
          event.refundedTetri, event.paymentState, event.providerPaymentRef, event.at);
    }
  }

  // ---------------------------------------------------------------- reads

  decision(payment_id: string): Decision {
    const order = this.order(payment_id);
    if (!order) throw new Error("ORDER_NOT_FOUND");
    return decisionOf(order);
  }

  /** The engine command for an order, built from what the core stored, never from the caller. */
  command(payment_id: string, action: Action, operationId: string, amountTetri?: number): Command {
    const order = this.order(payment_id);
    if (!order || order.cart_id === null) throw new Error("ORDER_NOT_FOUND");
    return {
      operationId, action, paymentId: payment_id, cartId: String(order.cart_id), cartHash: String(order.cart_hash),
      merchantId: String(order.shop), currency: "GEL", amountTetri: amountTetri ?? Number(order.total),
    };
  }

  /** Budget counted against the key right now: reservations, holds and captures, less refunds. */
  counted(key_id: string): number {
    return Number(this.db.prepare("SELECT COALESCE(SUM(reserved),0) AS n FROM fx_orders WHERE key_id=?").get(key_id)!.n);
  }

  /** Everything one order screen needs. Decision facts come from the core, payment facts from the engine. */
  orderView(engine: PaymentEngine, payment_id: string): OrderView {
    const order = this.order(payment_id);
    if (!order) throw new Error("ORDER_NOT_FOUND");
    const key = this.db.prepare("SELECT * FROM fx_keys WHERE id=?").get(String(order.key_id));
    const rule = key ? this.db.prepare("SELECT * FROM fx_rules WHERE id=?").get(String(key.rule)) : undefined;
    const decision = decisionOf(order);
    const total = order.total === null ? null : Number(order.total);
    const limit = rule ? Number(rule.per_order_max) : 0;
    return {
      payment_id,
      order: {
        cart_id: order.cart_id === null ? null : String(order.cart_id),
        cart_hash: order.cart_hash === null ? null : String(order.cart_hash),
        merchant_id: order.shop === null ? null : String(order.shop),
        items: order.cart_json === null ? [] : (JSON.parse(String(order.cart_json)) as Cart).items,
        goods_total_tetri: order.goods === null ? null : Number(order.goods),
        delivery_fee_tetri: order.fees === null ? null : Number(order.fees),
        total_tetri: total, currency: "GEL",
      },
      rule: {
        per_order_max_tetri: limit, over_limit: rule ? rule.over_limit as "ask" | "decline" : "decline",
        total_budget_tetri: rule && rule.total_budget !== null ? Number(rule.total_budget) : null,
        budget_counted_tetri: this.counted(String(order.key_id)),
      },
      decision: {
        status: decision.status, reasons: decision.reasons, reason_text: reasonText(decision, total, limit),
        approval_id: decision.approval_id ?? null,
      },
      payment: engine.getPayment(payment_id) ?? null,
      receipts: this.db.prepare("SELECT * FROM fx_receipts WHERE payment_id=? ORDER BY seq").all(payment_id).map(r => ({
        id: String(r.id), seq: Number(r.seq), state: String(r.state), amount_tetri: Number(r.amount),
        refunded_tetri: Number(r.refunded), provider_payment_ref: r.provider_ref === null ? null : String(r.provider_ref), at: String(r.at),
      })),
      events: engine.eventsSince(0, payment_id),
    };
  }

  private order(payment_id: string): Row | undefined {
    return this.db.prepare("SELECT * FROM fx_orders WHERE payment_id=?").get(payment_id);
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

/**
 * FIXTURE for the bank MCP tool `request_payment`: decide, then hand an approved attempt to
 * the engine. The provider is reached only through the engine, and only after a reservation.
 */
export async function requestPayment(core: FixtureCore, engine: PaymentEngine, input: PaymentRequestInput): Promise<Decision> {
  const decision = core.decide(input);
  return decision.status === "approved" ? executeHold(core, engine, decision.payment_id) : decision;
}

/** Send the hold for an order the core has reserved (also used after a one-time approval). */
export async function executeHold(core: FixtureCore, engine: PaymentEngine, payment_id: string): Promise<Decision> {
  try {
    await engine.apply(core.command(payment_id, "hold", `hold:${payment_id}`));
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;     // a refusal is a decision, not a crash
  }
  return core.decision(payment_id);
}

function decisionOf(order: Row): Decision {
  const status = String(order.status);
  return {
    payment_id: String(order.payment_id),
    status: APPROVED_STATES.has(status) ? "approved" : status === "pending_approval" ? "pending_approval"
      : status === "unknown" || status === "submitting" ? "unknown" : "declined",
    reasons: JSON.parse(String(order.reasons)) as string[],
    ...(order.approval_id === null ? {} : { approval_id: String(order.approval_id) }),
  };
}

function validCart(cart: Cart): boolean {
  const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,160}$/.test(value);
  const whole = (value: unknown) => Number.isSafeInteger(value);
  return id(cart.id) && id(cart.shop_id) && id(cart.delivery_ref) && cart.currency === "GEL"
    && typeof cart.expires_at === "string" && Number.isFinite(Date.parse(cart.expires_at))
    && whole(cart.fees_tetri) && cart.fees_tetri >= 0 && whole(cart.total_tetri) && cart.total_tetri > 0
    && Array.isArray(cart.items) && cart.items.length > 0 && cart.items.length <= 50
    && cart.items.every(item => item && typeof item.product_id === "string" && typeof item.name === "string"
      && whole(item.qty) && item.qty >= 1 && item.qty <= 99 && whole(item.unit_price_tetri) && item.unit_price_tetri > 0);
}

const gel = (tetri: number | null) => (tetri === null ? "?" : (tetri / 100).toFixed(2));

// Default wording so the console is readable today. The customer app keeps its own strings.
function reasonText(decision: Decision, total: number | null, limit: number): { en: string; ka: string } {
  if (decision.status === "approved") return { en: "Within the rule.", ka: "წესის ფარგლებშია." };
  if (decision.status === "unknown") return {
    en: "The payment's outcome is not confirmed yet. The budget stays reserved until it is reconciled.",
    ka: "გადახდის შედეგი ჯერ დადასტურებული არ არის. თანხა დარეზერვებული რჩება შედეგის დაზუსტებამდე.",
  };
  const texts: Record<string, { en: string; ka: string }> = {
    OVER_PER_ORDER: {
      en: `The order total of ${gel(total)} GEL is above the per-order limit of ${gel(limit)} GEL.`,
      ka: `შეკვეთის ჯამი (${gel(total)} ₾) აღემატება ერთი შეკვეთის ლიმიტს (${gel(limit)} ₾).`,
    },
    OVER_TOTAL_BUDGET: { en: "The order does not fit the remaining budget.", ka: "შეკვეთა დარჩენილ ბიუჯეტში არ ეტევა." },
    SHOP_NOT_ALLOWED: { en: "This shop is not on the allowed list.", ka: "ეს მაღაზია დაშვებულ სიაში არ არის." },
    APPROVAL_PENDING: { en: "Another approval is already waiting for the customer.", ka: "მომხმარებლის დასტურს უკვე ელოდება სხვა მოთხოვნა." },
    KEY_UNKNOWN: { en: "Unknown agent key.", ka: "აგენტის გასაღები უცნობია." },
    KEY_REVOKED: { en: "The agent key has been revoked.", ka: "აგენტის გასაღები გაუქმებულია." },
    KEY_EXPIRED: { en: "The agent key has expired.", ka: "აგენტის გასაღების ვადა ამოიწურა." },
    BAD_CART_SIGNATURE: { en: "The cart is not signed by the shop.", ka: "კალათას მაღაზიის ხელმოწერა არ აქვს." },
    INVALID_CART: { en: "The cart is not valid.", ka: "კალათა არასწორია." },
    AMOUNT_MISMATCH: { en: "The cart total does not equal items plus delivery.", ka: "კალათის ჯამი არ ემთხვევა ნივთებისა და მიწოდების ჯამს." },
    CART_EXPIRED: { en: "The cart has expired.", ka: "კალათის ვადა ამოიწურა." },
    CART_ALREADY_USED: { en: "This cart has already been used.", ka: "ეს კალათა უკვე გამოყენებულია." },
    DELIVERY_MISMATCH: { en: "The delivery address is not the customer's.", ka: "მიწოდების მისამართი მომხმარებლისა არ არის." },
    IDEMPOTENCY_CONFLICT: { en: "The same request id was used for a different request.", ka: "იგივე მოთხოვნის ID სხვა მოთხოვნაზე გამოიყენეს." },
    PAYMENT_DECLINED: { en: "The payment provider declined the payment.", ka: "გადახდის პროვაიდერმა გადახდა უარყო." },
  };
  const first = decision.reasons[0] ?? "";
  if (decision.status === "pending_approval") {
    const why = texts[first];
    return { en: `Waiting for the customer's one-time approval. ${why?.en ?? ""}`.trim(),
      ka: `ელოდება მომხმარებლის ერთჯერად დასტურს. ${why?.ka ?? ""}`.trim() };
  }
  return texts[first] ?? { en: `Declined: ${first}`, ka: `უარყოფილია: ${first}` };
}
