import { createPublicKey, randomBytes, type KeyObject } from "node:crypto";
import { z } from "zod";
import {
  CATEGORIES, CUSTOMER_ID, DELIVERY_REF, SHOP_IDS, canTransition, hashOf, isHardReason, newId, publicKeyFromB64u, sha256Hex, sign, verify,
  type ApprovalGrant, type AuditEvent, type Cart, type Category, type Decision, type DeliveryEvent, type DisputeDecision, type PaymentRequest, type PaymentState, type ReasonCode,
  type Product, type Receipt, type Rule, type Signed, type TaskCap,
} from "@qedi/shared/node";
import { merkleRoot, sealMemo, type SealChain } from "@qedi/seal";
import { claudeRuleModel, draftRule, type CallModel } from "./ai/rule-draft";
import { screenShop, type FilterModel } from "./ai/shop-filter";
import type { Db } from "./db";
import { recommend, type DisputeCase, type DisputeFacts, type DisputeReads, type ExplainDispute } from "./disputes";
import { createPasskeys, type Confirmation } from "./passkeys";
import { BankError, type HoldResult, type Rail, type ShopClient } from "./ports";
import { createSessions, type Session } from "./sessions";
import { judgeHold, type ChangeResult } from "./rails/rail";
import { summarize } from "./summary";

export interface BankDeps {
  db: Db;
  rail: Rail;
  shops: ShopClient;
  bankPrivateKey: KeyObject;
  shopPublicKey(shop_id: string): KeyObject;
  now?: () => Date;
  railTimeoutMs?: number;
  /**
   * The customer's saved card (one per customer in the MVP). When set, every rule pays with it,
   * whatever card the request names: the browser only ever sees a masked rec_id.
   * Unset in tests that bring their own funding, and outside mock mode until card linking lands.
   */
  savedCard?: { rec_id: string; masked: string };
  /** The rule converter's model. Default: Claude, created on first use so the bank starts without credentials. */
  ruleModel?: CallModel;
  /** Where receipt seals are written (Solana devnet). Unset: receipts stay unsealed and verify says "pending". */
  chain?: SealChain;
  /**
   * The shop-data filter on product search (src/ai/shop-filter.ts). "off" passes shop text through unscreened (the red
   * team's filter-off column); "rules" runs only the code rules; a model adds Claude for what the rules miss.
   * Unset: "off", so tests and the red-team world opt in. index.ts turns it on from QEDI_SHOP_FILTER (default "on").
   */
  shopFilter?: "off" | "rules" | FilterModel;
  /** The dispute agent (src/ai, #40): writes a dispute's reasoning, never its outcome. Unset or failing: recommend()'s reasoning stays. */
  explainDispute?: ExplainDispute;
}

type KeyRow = {
  id: string; rule_id: string; customer_id: string; agent_id: string; agent_public_key: string;
  secret_hash: string; status: "active" | "revoked"; created_at: string;
};
type PaymentRow = {
  id: string; key_id: string; rule_id: string; idempotency_key: string | null; request_hash: string;
  cart_id: string | null; shop_id: string | null; cart_json: string | null; cart_hash: string | null;
  amount_tetri: number; refunded_tetri: number; period_start: string; state: PaymentState; reasons: string;
  tbc_pay_id: string | null; created_at: string; updated_at: string;
};
type ApprovalRow = {
  id: string; payment_id: string; grant_json: string; signed_cart: string; reasons: string; created_at: string; approved_at: string | null;
};

const DAY_MS = 86_400_000;
const STALE_MS = 5 * 60_000;
const TBILISI_MS = 4 * 3600_000; // Tbilisi is UTC+4 all year
const MAX_UNIT_TETRI = 1_000_000_000;
// ponytail: the customer's complaint waits for the dispute agent; file first and explain in the background if this is too slow on stage.
const EXPLAIN_TIMEOUT_MS = 60_000;
// States whose amount counts against budgets. Only a definite failure (released, declined) frees budget.
const COUNTED: PaymentState[] = ["reserved", "submitting", "unknown", "held", "captured", "refunded"];
const COUNTED_SQL = COUNTED.map(s => `'${s}'`).join(",");

// Calendar week (from Monday) or month in Tbilisi time, as a UTC ISO string. "" when the rule has no period.
export function periodStart(at: Date, kind?: "week" | "month"): string {
  if (!kind) return "";
  const t = new Date(at.getTime() + TBILISI_MS);
  const [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()];
  const start = kind === "month" ? Date.UTC(y, m, 1) : Date.UTC(y, m, d - ((t.getUTCDay() + 6) % 7));
  return new Date(start - TBILISI_MS).toISOString();
}

class IllegalTransition extends BankError {
  constructor(readonly payment_id: string, readonly from: PaymentState, readonly to: PaymentState) {
    super(409, "ILLEGAL_TRANSITION", `A payment can't move from ${from} to ${to}`);
  }
}

const tetri = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const RuleInput = z.strictObject({
  id: z.string().regex(/^rule_[\w-]+$/).optional(),
  customer_id: z.literal(CUSTOMER_ID),
  funding: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("tbc_saved_card"), rec_id: z.string().min(1), masked: z.string().min(1) }),
    z.strictObject({ kind: z.literal("solana_allowance"), owner: z.string().min(1), mint: z.string().min(1) }),
  ]),
  total_budget_tetri: tetri.optional(),
  period: z.strictObject({ kind: z.enum(["week", "month"]), budget_tetri: tetri }).optional(),
  per_order_max_tetri: tetri.optional(),
  categories: z.array(z.enum(CATEGORIES)).min(1),
  category_budgets_tetri: z.partialRecord(z.enum(CATEGORIES), tetri).optional(),
  shops: z.array(z.enum(SHOP_IDS)).min(1),
  expires_at: z.iso.datetime().optional(),
  over_limit: z.enum(["ask", "decline"]),
  created_at: z.iso.datetime().optional(),
}).refine(r => r.total_budget_tetri !== undefined || r.period !== undefined, "Set a total or a period budget");
const CreateRuleInput = z.strictObject({
  rule: RuleInput,
  agent_id: z.string().min(1).max(100),
  agent_public_key: z.string(),
  assertion: z.unknown().optional(),
});
const ReconcileInput = z.strictObject({ outcome: z.enum(["held", "declined"]), tbc_pay_id: z.string().min(1).optional() });
const DraftInput = z.strictObject({ text: z.string().trim().min(1).max(2000) });
const DisputeInput = z.strictObject({ payment_id: z.string().min(1), text: z.string().trim().min(1).max(2000) });
const ConfirmInput = z.strictObject({ confirm: z.boolean() });
const AnswerInput = z.strictObject({ approve: z.boolean(), assertion: z.unknown().optional() });
const TaskInput = z.strictObject({
  max_tetri: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  categories: z.array(z.enum(CATEGORIES)).min(1).optional(),
  expires_at: z.iso.datetime(),
});
// Shape only, and loose, so the shop's signature still verifies over everything it sent.
const SignedDelivery = z.looseObject({
  domain: z.string(), signer: z.string(), sig: z.string(),
  payload: z.looseObject({
    payment_id: z.string(), shop_id: z.string(), kind: z.enum(["delivered", "failed", "wrong_item"]),
    at: z.string(), note: z.string().max(500).optional(),
  }),
});

const isInt = (n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number =>
  Number.isSafeInteger(n) && (n as number) >= min && (n as number) <= max;
const subtotal = (cart: Cart) => cart.items.reduce((sum, i) => sum + i.qty * i.unit_price_tetri, 0);

function validCart(cart: Cart): boolean {
  // ponytail: no "unknown product" lookup; the shop's signature vouches for its own catalogue.
  return typeof cart.id === "string" && cart.currency === "GEL" && Array.isArray(cart.items) && cart.items.length > 0
    && cart.items.every(i => typeof i.product_id === "string" && isInt(i.qty, 1, 99)
      && isInt(i.unit_price_tetri, 1, MAX_UNIT_TETRI) && (CATEGORIES as readonly string[]).includes(i.category))
    && isInt(cart.fees_tetri, 0) && isInt(cart.total_tetri, 0);
}

function categorySubtotals(cart: Cart): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of cart.items) out[i.category] = (out[i.category] ?? 0) + i.qty * i.unit_price_tetri;
  return out;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("rail timeout")), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export type Bank = ReturnType<typeof createBank>;

export function createBank(deps: BankDeps) {
  const { db, rail, shops, bankPrivateKey, shopPublicKey } = deps;
  const now = deps.now ?? (() => new Date());
  const iso = () => now().toISOString();
  const railTimeoutMs = deps.railTimeoutMs ?? 15_000;
  const passkeys = createPasskeys(db, now);
  const sessions = createSessions(db, now);
  const passkeyRequired = () => new BankError(401, "PASSKEY_REQUIRED", "Confirm with your passkey");

  const getKey = (id: string) => db.prepare("SELECT * FROM keys WHERE id = ?").get(id) as KeyRow | undefined;
  const getPayment = (id: string) => db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as PaymentRow | undefined;
  const paymentsOf = (keyId: string, state: PaymentState) =>
    db.prepare("SELECT * FROM payments WHERE key_id = ? AND state = ?").all(keyId, state) as PaymentRow[];
  const ruleOf = (key: KeyRow) => {
    const row = db.prepare("SELECT json, rule_hash FROM rules WHERE id = ?").get(key.rule_id) as { json: string; rule_hash: string };
    return { rule: JSON.parse(row.json) as Rule, rule_hash: row.rule_hash };
  };
  const isFlagged = (shop_id: string) => !!db.prepare("SELECT 1 FROM flagged_shops WHERE shop_id = ?").get(shop_id);
  const approvalOf = (payment_id: string) => db.prepare("SELECT * FROM approvals WHERE payment_id = ?").get(payment_id) as ApprovalRow | undefined;

  // Audit events are emitted to listeners only after their transaction commits.
  const listeners = new Set<(e: AuditEvent) => void>();
  let pending: AuditEvent[] | null = null;
  const emit = (e: AuditEvent) => listeners.forEach(listener => { try { listener(e); } catch { /* a dead listener must not break payments */ } });

  function audit(kind: AuditEvent["kind"], subject_id: string, reasons?: ReasonCode[], data?: Record<string, unknown>) {
    const e: AuditEvent = { id: newId("evt"), at: iso(), kind, subject_id };
    if (reasons?.length) e.reasons = reasons;
    if (data) e.data = data;
    db.prepare("INSERT INTO audit_events (id, at, kind, subject_id, reasons, data) VALUES (?, ?, ?, ?, ?, ?)")
      .run(e.id, e.at, e.kind, e.subject_id, e.reasons ? JSON.stringify(e.reasons) : null, e.data ? JSON.stringify(e.data) : null);
    if (pending) pending.push(e); else emit(e);
  }

  function inTx<T>(fn: () => T): T {
    if (pending) return fn();
    pending = [];
    try {
      const out = db.transaction(fn).immediate();
      const events = pending;
      pending = null;
      events.forEach(emit);
      return out;
    } catch (err) {
      pending = null;
      // The rollback removed everything, so record the refused move on its own.
      if (err instanceof IllegalTransition) {
        audit("payment.state", err.payment_id, undefined, { from: err.from, to: err.to, error: "ILLEGAL_TRANSITION" });
      }
      throw err;
    }
  }

  function writeReceipt(p: PaymentRow) {
    const seq = (db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM receipts").get() as { n: number }).n;
    const { rule_hash } = ruleOf(getKey(p.key_id)!);
    const receipt: Receipt = {
      id: newId("rcpt"), seq, payment_id: p.id, rule_hash, cart_hash: p.cart_hash ?? "",
      amount_tetri: p.amount_tetri, state: p.state, at: p.updated_at,
    };
    const approval = approvalOf(p.id);
    if (approval?.approved_at) receipt.approval_id = approval.id;
    if (p.refunded_tetri) receipt.refunded_tetri = p.refunded_tetri;
    if (p.tbc_pay_id) receipt.tbc_pay_id = p.tbc_pay_id;
    const signed = sign("qedi/receipt/v1", receipt, "bank", bankPrivateKey);
    db.prepare("INSERT INTO receipts (seq, id, payment_id, signed, at) VALUES (?, ?, ?, ?, ?)")
      .run(seq, receipt.id, p.id, JSON.stringify(signed), receipt.at);
  }

  function transition(p: PaymentRow, to: PaymentState, extra: { reasons?: ReasonCode[]; tbc_pay_id?: string; refunded_tetri?: number } = {}): PaymentRow {
    if (!canTransition(p.state, to)) throw new IllegalTransition(p.id, p.state, to);
    db.prepare(`UPDATE payments SET state = ?, reasons = COALESCE(?, reasons), tbc_pay_id = COALESCE(?, tbc_pay_id),
        refunded_tetri = COALESCE(?, refunded_tetri), updated_at = ? WHERE id = ?`)
      .run(to, extra.reasons ? JSON.stringify(extra.reasons) : null, extra.tbc_pay_id ?? null, extra.refunded_tetri ?? null, iso(), p.id);
    const next = getPayment(p.id)!;
    writeReceipt(next);
    const fromRail = p.state === "submitting" || p.state === "unknown";
    audit("payment.state", p.id, extra.reasons, { from: p.state, to, ...(fromRail ? { rail: rail.label } : {}) });
    return next;
  }

  function insertPayment(f: {
    key: KeyRow; idempotency_key: string | null; request_hash: string; cart?: Cart;
    state: "pending_approval" | "reserved" | "declined"; reasons: ReasonCode[]; period_start: string;
  }): PaymentRow {
    const id = newId("pay");
    const at = iso();
    const cart = f.cart;
    const amount = cart && isInt(cart.total_tetri, 0) ? cart.total_tetri : 0;
    db.prepare(`INSERT INTO payments (id, key_id, rule_id, idempotency_key, request_hash, cart_id, shop_id, cart_json, cart_hash,
        amount_tetri, period_start, state, reasons, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, f.key.id, f.key.rule_id, f.idempotency_key, f.request_hash,
        typeof cart?.id === "string" ? cart.id : null, typeof cart?.shop_id === "string" ? cart.shop_id : null,
        cart ? JSON.stringify(cart) : null, cart ? hashOf(cart) : null,
        amount, f.period_start, f.state, JSON.stringify(f.reasons), at, at);
    const p = getPayment(id)!;
    writeReceipt(p);
    audit("payment.decided", id, f.reasons, { key_id: f.key.id, shop_id: p.shop_id, amount_tetri: amount, state: f.state });
    audit("payment.state", id, undefined, { from: "new", to: f.state });
    return p;
  }

  function usage(rule: Rule, at: Date) {
    const ps = periodStart(at, rule.period?.kind);
    const rows = db.prepare(`SELECT amount_tetri, refunded_tetri, period_start, cart_json FROM payments WHERE rule_id = ? AND state IN (${COUNTED_SQL})`)
      .all(rule.id) as Pick<PaymentRow, "amount_tetri" | "refunded_tetri" | "period_start" | "cart_json">[];
    let total = 0, period = 0;
    const categories: Record<string, number> = {};
    for (const r of rows) {
      total += r.amount_tetri - r.refunded_tetri;
      if (r.period_start === ps) period += r.amount_tetri - r.refunded_tetri;
      // ponytail: a payment leaves category usage only once fully refunded; split refunds per item if partial ones land.
      if (r.cart_json && r.refunded_tetri < r.amount_tetri && (!rule.period || r.period_start === ps)) {
        for (const [c, n] of Object.entries(categorySubtotals(JSON.parse(r.cart_json) as Cart))) categories[c] = (categories[c] ?? 0) + n;
      }
    }
    return { total, period, categories };
  }

  function remaining(rule: Rule) {
    const used = usage(rule, now());
    const caps = Object.entries(rule.category_budgets_tetri ?? {}) as [Category, number][];
    return {
      ...(rule.total_budget_tetri !== undefined ? { total_tetri: Math.max(0, rule.total_budget_tetri - used.total) } : {}),
      ...(rule.period ? { period_tetri: Math.max(0, rule.period.budget_tetri - used.period), period_kind: rule.period.kind } : {}),
      ...(rule.per_order_max_tetri !== undefined ? { per_order_tetri: rule.per_order_max_tetri } : {}),
      ...(caps.length ? { categories_tetri: Object.fromEntries(caps.map(([c, cap]) => [c, Math.max(0, cap - (used.categories[c] ?? 0))])) } : {}),
    };
  }

  // The customer's cap for the current task while it lasts, and what's been spent since it was set.
  function taskOf(keyId: string, at: Date) {
    const row = db.prepare("SELECT json, after_rowid FROM tasks WHERE key_id = ?").get(keyId) as { json: string; after_rowid: number } | undefined;
    if (!row) return undefined;
    const task = JSON.parse(row.json) as TaskCap;
    if (!(Date.parse(task.expires_at) > at.getTime())) return undefined;
    const { used } = db.prepare(`SELECT COALESCE(SUM(amount_tetri - refunded_tetri), 0) AS used FROM payments
      WHERE key_id = ? AND rowid > ? AND state IN (${COUNTED_SQL})`).get(keyId, row.after_rowid) as { used: number };
    return { task, used };
  }

  function keyReasons(key: KeyRow, rule: Rule, t: number): ReasonCode[] {
    const reasons: ReasonCode[] = [];
    if (key.status !== "active") reasons.push("KEY_REVOKED");
    if (!(Date.parse(rule.expires_at) > t)) reasons.push("KEY_EXPIRED");
    return reasons;
  }

  function check(key: KeyRow, rule: Rule, signed: Signed<PaymentRequest>, at: Date): ReasonCode[] {
    const t = at.getTime();
    const req = signed.payload;
    const reasons = keyReasons(key, rule, t);
    if (signed.signer !== key.agent_id || req.agent_id !== key.agent_id
      || !verify(signed, "qedi/payment-request/v1", key.agent_public_key)) reasons.push("BAD_AGENT_SIGNATURE");
    if (!(Math.abs(t - Date.parse(req.ts)) <= STALE_MS)) reasons.push("STALE_REQUEST");

    const signedCart = req.cart;
    const cart = signedCart.payload;
    if (!(SHOP_IDS as readonly string[]).includes(cart.shop_id) || signedCart.signer !== cart.shop_id
      || !verify(signedCart, "qedi/cart/v1", shopPublicKey(cart.shop_id))) {
      reasons.push("BAD_CART_SIGNATURE");
      return reasons; // nothing in the cart can be trusted
    }
    return [...reasons, ...cartReasons(key.id, rule, cart, at)];
  }

  // What a valid cart breaks of the rule itself, whatever was spent before it.
  function ruleReasons(rule: Rule, cart: Cart): ReasonCode[] {
    const reasons: ReasonCode[] = [];
    if (!rule.shops.includes(cart.shop_id)) reasons.push("SHOP_NOT_ALLOWED");
    if (cart.items.some(i => !rule.categories.includes(i.category))) reasons.push("CATEGORY_NOT_ALLOWED");
    if (rule.per_order_max_tetri !== undefined && cart.total_tetri > rule.per_order_max_tetri) reasons.push("OVER_PER_ORDER");
    return reasons;
  }

  // The shop-signed cart against the rule, the task cap and the budgets as of `at`. `self` is a payment being re-checked.
  function cartReasons(keyId: string, rule: Rule, cart: Cart, at: Date, self = ""): ReasonCode[] {
    const reasons: ReasonCode[] = [];
    if (!(Date.parse(cart.expires_at) > at.getTime())) reasons.push("CART_EXPIRED");
    if (db.prepare("SELECT 1 FROM payments WHERE cart_id = ? AND state != 'declined' AND id != ?").get(cart.id, self)) reasons.push("CART_ALREADY_USED");
    const valid = validCart(cart);
    if (!valid) reasons.push("INVALID_CART");
    else if (cart.total_tetri !== subtotal(cart) + cart.fees_tetri) reasons.push("AMOUNT_MISMATCH");
    if (cart.delivery_ref !== DELIVERY_REF) reasons.push("DELIVERY_MISMATCH");
    if (isFlagged(cart.shop_id)) reasons.push("SHOP_FLAGGED");
    if (!valid) return reasons;

    reasons.push(...ruleReasons(rule, cart));
    const used = usage(rule, at);
    if (rule.period && used.period + cart.total_tetri > rule.period.budget_tetri) reasons.push("OVER_PERIOD_BUDGET");
    const caps = rule.category_budgets_tetri ?? {};
    if (Object.entries(categorySubtotals(cart)).some(([c, n]) => {
      const cap = caps[c as Category];
      return cap !== undefined && (used.categories[c] ?? 0) + n > cap;
    })) reasons.push("OVER_CATEGORY_BUDGET");
    if (rule.total_budget_tetri !== undefined && used.total + cart.total_tetri > rule.total_budget_tetri) reasons.push("OVER_TOTAL_BUDGET");
    const t = taskOf(keyId, at);
    if (t?.task.categories && !reasons.includes("CATEGORY_NOT_ALLOWED")
      && cart.items.some(i => !t.task.categories!.includes(i.category))) reasons.push("CATEGORY_NOT_ALLOWED");
    if (t && t.used + cart.total_tetri > t.task.max_tetri) reasons.push("OVER_TASK_BUDGET");
    return reasons;
  }

  function decision(p: PaymentRow): Decision {
    const reasons = JSON.parse(p.reasons) as ReasonCode[];
    const approved = ["held", "captured", "refunded"].includes(p.state) || (p.state === "released" && !!p.tbc_pay_id);
    const status: Decision["status"] = approved ? "approved"
      : p.state === "declined" || p.state === "released" ? "declined"
      : p.state === "pending_approval" ? "pending_approval" : "unknown";
    const approval = approvalOf(p.id);
    return { payment_id: p.id, status, reasons, ...(approval ? { approval_id: approval.id } : {}) };
  }

  function activeKey(keyId: string) {
    const key = getKey(keyId);
    if (!key) throw new BankError(401, "KEY_UNKNOWN", "Unknown agent key");
    if (key.status !== "active") throw new BankError(403, "KEY_REVOKED", "This agent key has been revoked");
    const { rule } = ruleOf(key);
    if (!(Date.parse(rule.expires_at) > now().getTime())) throw new BankError(403, "KEY_EXPIRED", "This agent key has expired");
    return { key, rule };
  }

  // Step 1: idempotency, checks and the reservation, all in one BEGIN IMMEDIATE transaction.
  function reserve(keyId: string, signed: Signed<PaymentRequest>): { payment: PaymentRow; replay: boolean } {
    return inTx(() => {
      const key = getKey(keyId);
      if (!key) throw new BankError(401, "KEY_UNKNOWN", "Unknown agent key");
      const { rule, rule_hash } = ruleOf(key);
      const at = now();
      const req = signed.payload;
      const request_hash = hashOf(req);
      const prior = db.prepare("SELECT * FROM payments WHERE key_id = ? AND idempotency_key = ?").get(key.id, req.idempotency_key) as PaymentRow | undefined;
      if (prior?.request_hash === request_hash) return { payment: prior, replay: true };
      const period_start = periodStart(at, rule.period?.kind);
      const cart = req.cart?.payload;
      if (prior) {
        return { payment: insertPayment({ key, idempotency_key: null, request_hash, cart, state: "declined", reasons: ["IDEMPOTENCY_CONFLICT"], period_start }), replay: false };
      }
      const reasons = check(key, rule, signed, at);
      // Only flexible reasons, and the rule says ask: the customer decides on this exact cart.
      if (reasons.length && rule.over_limit === "ask" && !reasons.some(isHardReason)) {
        expireApprovals();
        if (!paymentsOf(key.id, "pending_approval").length) {
          const p = insertPayment({ key, idempotency_key: req.idempotency_key, request_hash, cart, state: "pending_approval", reasons, period_start });
          const grant: ApprovalGrant = { cart_hash: p.cart_hash!, rule_hash, key_id: key.id, amount_tetri: p.amount_tetri, expires_at: cart.expires_at };
          const id = newId("appr");
          db.prepare("INSERT INTO approvals (id, payment_id, grant_json, signed_cart, reasons, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(id, p.id, JSON.stringify(grant), JSON.stringify(req.cart), JSON.stringify(reasons), iso());
          audit("approval.requested", id, reasons, { payment_id: p.id, amount_tetri: p.amount_tetri });
          return { payment: p, replay: false };
        }
        reasons.push("APPROVAL_PENDING"); // one approval waits at a time
      }
      const state = reasons.length ? "declined" : "reserved";
      return { payment: insertPayment({ key, idempotency_key: req.idempotency_key, request_hash, cart, state, reasons, period_start }), replay: false };
    });
  }

  // Step 2: write "submitting" (re-checking the key), call the rail outside any transaction, record the outcome.
  async function submit(paymentId: string): Promise<PaymentRow> {
    let sending: PaymentRow | undefined;
    try {
      sending = inTx(() => {
        const p = getPayment(paymentId);
        if (!p) throw new BankError(404, "NOT_FOUND", "Unknown payment");
        if (p.state !== "reserved") return undefined;
        const key = getKey(p.key_id)!;
        if (key.status !== "active") return transition(p, "released", { reasons: ["KEY_REVOKED"] });
        if (!(Date.parse(ruleOf(key).rule.expires_at) > now().getTime())) return transition(p, "released", { reasons: ["KEY_EXPIRED"] });
        const cart: Cart = JSON.parse(p.cart_json!);
        if (!(Date.parse(cart.expires_at) > now().getTime())) return transition(p, "released", { reasons: ["CART_EXPIRED"] });
        return transition(p, "submitting");
      });
    } catch (err) {
      if (err instanceof BankError) throw err;
      // Nothing was sent yet, so the reservation can go.
      return inTx(() => {
        const p = getPayment(paymentId)!;
        return p.state === "reserved" ? transition(p, "released", { reasons: ["INTERNAL"] }) : p;
      });
    }
    if (!sending) return getPayment(paymentId)!;
    if (sending.state !== "submitting") return sending;

    const { rule } = ruleOf(getKey(sending.key_id)!);
    let result: HoldResult | undefined;
    try {
      result = await withTimeout(rail.executeHold({ payment_id: sending.id, amount_tetri: sending.amount_tetri, funding: rule.funding }), railTimeoutMs);
    } catch {
      result = undefined; // timeout, 5xx or lost response: the outcome is unknown
    }
    const final = inTx(() => {
      const p = getPayment(sending.id)!;
      if (p.state !== "submitting") return p;
      if (result?.outcome === "held" && typeof result.tbc_pay_id === "string") return transition(p, "held", { tbc_pay_id: result.tbc_pay_id });
      if (result?.outcome === "declined") return transition(p, "declined", { reasons: ["PAYMENT_DECLINED"] });
      return transition(p, "unknown");
    });
    placeOrder(final);
    return final;
  }

  // After a hold, the shop gets the order. A failure is recorded; the hold stays.
  function placeOrder(p: PaymentRow) {
    if (p.state !== "held" || !p.shop_id || !p.cart_id) return;
    shops.placeOrder(p.shop_id, p.cart_id, p.id)
      .catch(() => audit("payment.state", p.id, undefined, { place_order: "failed" }));
  }

  const changing = new Set<string>(); // ponytail: one bank process; a DB marker if there are ever more

  // Capture (on delivery) or release (the customer cancels) a hold at TBC, or refund a capture in full (a confirmed
  // dispute), outside any transaction. The state changes only on TBC's confirmation. A lost or refused answer leaves
  // the payment as it is; TBC's own record then decides, and asking again is safe because the rail reads that record first.
  async function changeHold(paymentId: string, kind: "capture" | "cancel" | "refund"): Promise<PaymentRow> {
    const p = getPayment(paymentId);
    if (!p) throw new BankError(404, "NOT_FOUND", "Unknown payment");
    const from: PaymentState = kind === "refund" ? "captured" : "held";
    const to: PaymentState = kind === "capture" ? "captured" : kind === "cancel" ? "released" : "refunded";
    if (p.state !== from || !p.tbc_pay_id) return inTx(() => { throw new IllegalTransition(p.id, p.state, to); });
    if (changing.has(p.id)) throw new BankError(409, "IN_PROGRESS", "This payment is already being changed at TBC");
    changing.add(p.id);
    try {
      const tbc_pay_id = p.tbc_pay_id;
      audit("payment.state", p.id, undefined, { [kind]: "sending", rail: rail.label }); // saved before the call
      let result: ChangeResult | undefined;
      try {
        // TBC's cancel releases a hold or refunds a capture. Captures are always the full amount, and so is the refund.
        const input = { payment_id: p.id, tbc_pay_id, amount_tetri: p.amount_tetri };
        result = await withTimeout(kind === "capture" ? rail.capture(input) : rail.cancel(input), railTimeoutMs);
      } catch {
        result = undefined;
      }
      let done = result?.outcome === "done";
      if (!done) {
        // An earlier answer may have been lost after TBC did it: its record decides.
        const r = await rail.details(tbc_pay_id).catch(() => undefined);
        done = !!r && (r.payment_id ?? p.id) === p.id && r.currency === "GEL" && (kind === "capture"
          ? r.status === "succeeded" && r.captured_tetri === p.amount_tetri
          : r.status === "returned" && r.returned_tetri === p.amount_tetri);
      }
      if (!done) {
        const reason = result?.outcome === "declined" ? result.reason : undefined;
        audit("payment.state", p.id, undefined, { [kind]: result ? "declined" : "unknown", ...(reason ? { reason } : {}), rail: rail.label });
        throw result
          ? new BankError(409, "RAIL_DECLINED", `TBC refused the ${kind}`)
          : new BankError(502, "RAIL_UNCERTAIN", `TBC didn't confirm the ${kind}. The payment stays as it is; try again`);
      }
      return inTx(() => {
        const current = getPayment(p.id)!;
        if (current.state !== from) return current;
        return transition(current, to, kind === "refund" ? { refunded_tetri: current.amount_tetri } : {});
      });
    } finally {
      changing.delete(p.id);
    }
  }

  // POST /shop-events: a shop's signed delivery event. "delivered" captures the hold. A failed
  // delivery or a wrong item is only recorded, as evidence for a dispute: no money moves on it.
  async function shopEvent(body: unknown) {
    const parsed = SignedDelivery.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", "Expected a Signed<DeliveryEvent>");
    const signed = parsed.data as unknown as Signed<DeliveryEvent>;
    const ev = signed.payload;
    if (!(SHOP_IDS as readonly string[]).includes(ev.shop_id) || signed.signer !== ev.shop_id
      || !verify(signed, "qedi/delivery/v1", shopPublicKey(ev.shop_id))) {
      throw new BankError(401, "BAD_SIGNATURE", "This event isn't signed by that shop");
    }
    const p = getPayment(ev.payment_id);
    if (!p || p.shop_id !== ev.shop_id) throw new BankError(404, "NOT_FOUND", "That shop has no payment with this id");
    db.prepare("INSERT OR IGNORE INTO delivery_events (hash, payment_id, kind, signed, received_at) VALUES (?, ?, ?, ?, ?)")
      .run(hashOf(ev), p.id, ev.kind, JSON.stringify(signed), iso());
    if (ev.kind === "delivered" && p.state === "held") {
      try {
        return { ok: true, state: (await changeHold(p.id, "capture")).state };
      } catch (err) {
        if (!(err instanceof BankError)) throw err; // recorded in the audit log; the shop can send the event again
      }
    }
    return { ok: true, state: getPayment(p.id)!.state };
  }

  async function requestPayment(keyId: string, signed: Signed<PaymentRequest>): Promise<Decision> {
    let reserved: { payment: PaymentRow; replay: boolean };
    try {
      reserved = reserve(keyId, signed);
    } catch (err) {
      if (err instanceof BankError) throw err;
      const key = getKey(keyId)!;
      let request_hash = "";
      try { request_hash = hashOf(signed.payload); } catch { /* unhashable input */ }
      // No idempotency key stored, so the agent can retry once the fault is fixed.
      return decision(inTx(() => insertPayment({ key, idempotency_key: null, request_hash, state: "declined", reasons: ["INTERNAL"], period_start: "" })));
    }
    if (reserved.replay || reserved.payment.state !== "reserved") return decision(reserved.payment);
    return decision(await submit(reserved.payment.id));
  }

  // A pending approval lapses with its cart.
  function expireApprovals() {
    const t = now().getTime();
    for (const p of db.prepare("SELECT * FROM payments WHERE state = 'pending_approval'").all() as PaymentRow[]) {
      if (!(Date.parse((JSON.parse(p.cart_json!) as Cart).expires_at) > t)) transition(p, "declined", { reasons: ["CART_EXPIRED"] });
    }
  }

  function listApprovals() {
    inTx(expireApprovals);
    const rows = db.prepare(`SELECT a.* FROM approvals a JOIN payments p ON p.id = a.payment_id
      WHERE p.state = 'pending_approval' ORDER BY a.created_at`).all() as ApprovalRow[];
    return rows.map(a => ({
      id: a.id, payment_id: a.payment_id, cart: JSON.parse(a.signed_cart) as Signed<Cart>,
      grant: JSON.parse(a.grant_json) as ApprovalGrant, reasons: JSON.parse(a.reasons) as ReasonCode[],
    }));
  }

  // The customer's answer, once. A yes re-runs every check as of now and reserves in the same transaction;
  // it covers only the flexible reasons the customer was shown, for this payment's own signed cart.
  async function answerApproval(approvalId: string, body: unknown): Promise<Decision> {
    const parsed = AnswerInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    const { approve, assertion } = parsed.data;
    // A yes needs the customer's passkey over this approval's grant, once they have one. A no only declines, so it doesn't.
    const grant = db.prepare("SELECT grant_json FROM approvals WHERE id = ?").get(approvalId) as { grant_json: string } | undefined;
    const confirmation = approve && grant && passkeys.required()
      ? await passkeys.check("approval", hashOf(JSON.parse(grant.grant_json)), assertion) : undefined;
    const answered = inTx(() => {
      const a = db.prepare("SELECT * FROM approvals WHERE id = ?").get(approvalId) as ApprovalRow | undefined;
      if (!a) throw new BankError(404, "NOT_FOUND", "Unknown approval");
      const p = getPayment(a.payment_id)!;
      if (p.state !== "pending_approval") throw new BankError(409, "ALREADY_ANSWERED", "This approval was already answered or has lapsed");
      if (confirmation) passkeys.use(confirmation, a.id, a.grant_json);
      else if (approve && passkeys.required()) throw passkeyRequired();
      audit("approval.answered", a.id, undefined, { payment_id: p.id, approve });
      if (!approve) return transition(p, "declined", { reasons: ["CUSTOMER_DECLINED"] });
      const key = getKey(p.key_id)!;
      const { rule } = ruleOf(key);
      const at = now();
      const shown = JSON.parse(a.reasons) as ReasonCode[];
      const found = [...keyReasons(key, rule, at.getTime()), ...cartReasons(key.id, rule, JSON.parse(p.cart_json!) as Cart, at, p.id)];
      const blocking = found.filter(r => isHardReason(r) || !shown.includes(r));
      if (blocking.length) return transition(p, "declined", { reasons: blocking });
      db.prepare("UPDATE approvals SET approved_at = ? WHERE id = ?").run(iso(), a.id);
      db.prepare("UPDATE payments SET period_start = ? WHERE id = ?").run(periodStart(at, rule.period?.kind), p.id); // counts in the period it's approved in
      return transition(getPayment(p.id)!, "reserved", { reasons: [] }); // approved: no reasons left; approval_id says why
    });
    return decision(answered.state === "reserved" ? await submit(answered.id) : answered);
  }

  function parseRule(body: unknown) {
    const parsed = CreateRuleInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_RULE", z.prettifyError(parsed.error));
    return parsed.data;
  }

  // POST /api/rules. Once the customer has a passkey, a rule needs one over the RuleGrant the customer saw:
  // the rule as drafted (card masked), and the agent it's for.
  async function confirmRule(body: unknown) {
    const { rule, agent_id, agent_public_key, assertion } = parseRule(body);
    const confirmation = passkeys.required() ? await passkeys.check("rule", hashOf({ rule, agent_id, agent_public_key }), assertion) : undefined;
    return createRule(body, confirmation);
  }

  function createRule(body: unknown, confirmation?: Confirmation) {
    const { rule: input, agent_id, agent_public_key } = parseRule(body);
    try { publicKeyFromB64u(agent_public_key); } catch {
      throw new BankError(400, "INVALID_AGENT_KEY", "agent_public_key must be a base64url Ed25519 public key");
    }
    const created_at = input.created_at ?? iso();
    const rule: Rule = {
      ...input,
      funding: input.funding.kind === "tbc_saved_card" ? fundingOf(input.funding) : input.funding,
      id: input.id ?? newId("rule"),
      created_at,
      expires_at: input.expires_at ?? new Date(Date.parse(created_at) + 30 * DAY_MS).toISOString(),
    };
    if (!(Date.parse(rule.expires_at) > now().getTime())) throw new BankError(400, "INVALID_RULE", "expires_at must be in the future");
    const rule_hash = hashOf(rule);
    const secret = "agk_" + randomBytes(32).toString("base64url");
    const key_id = newId("key");
    inTx(() => {
      if (db.prepare("SELECT 1 FROM keys WHERE customer_id = ? AND status = 'active'").get(rule.customer_id)) {
        throw new BankError(409, "KEY_EXISTS", "Revoke the active agent key before creating a new rule");
      }
      if (db.prepare("SELECT 1 FROM rules WHERE id = ?").get(rule.id)) throw new BankError(409, "RULE_EXISTS", "This rule id is taken");
      if (confirmation) passkeys.use(confirmation, rule.id, summarize(rule));
      else if (passkeys.required()) throw passkeyRequired();
      db.prepare("INSERT INTO rules (id, customer_id, json, rule_hash, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(rule.id, rule.customer_id, JSON.stringify(rule), rule_hash, summarize(rule), rule.created_at);
      db.prepare("INSERT INTO keys (id, rule_id, customer_id, agent_id, agent_public_key, secret_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)")
        .run(key_id, rule.id, rule.customer_id, agent_id, agent_public_key, sha256Hex(secret), iso());
      audit("rule.created", rule.id, undefined, { rule_hash });
      audit("key.issued", key_id, undefined, { rule_id: rule.id, agent_id });
    });
    return { rule_id: rule.id, key_id, secret };
  }

  function revokeKey(keyId: string) {
    return inTx(() => {
      const key = getKey(keyId);
      if (!key) throw new BankError(404, "NOT_FOUND", "Unknown agent key");
      if (key.status === "active") {
        db.prepare("UPDATE keys SET status = 'revoked' WHERE id = ?").run(keyId);
        audit("key.revoked", keyId);
      }
      for (const p of paymentsOf(keyId, "reserved")) transition(p, "released", { reasons: ["KEY_REVOKED"] });
      for (const p of paymentsOf(keyId, "pending_approval")) transition(p, "declined", { reasons: ["KEY_REVOKED"] });
      return { ok: true, held_payment_ids: paymentsOf(keyId, "held").map(p => p.id) };
    });
  }

  const parseReconcile = (body: unknown) => {
    const parsed = ReconcileInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    return parsed.data;
  };

  // Settles a payment in doubt with an outcome already checked against the provider's record:
  // by /tbc/callback (rails/callback.ts runs judgeHold first) or by reconcileChecked. Not for raw analyst input.
  function reconcile(paymentId: string, body: unknown) {
    const { outcome, tbc_pay_id } = parseReconcile(body);
    const next = inTx(() => {
      const p = getPayment(paymentId);
      if (!p) throw new BankError(404, "NOT_FOUND", "Unknown payment");
      if (p.state !== "unknown") throw new IllegalTransition(p.id, p.state, outcome);
      if (tbc_pay_id && db.prepare("SELECT 1 FROM payments WHERE tbc_pay_id = ? AND id != ?").get(tbc_pay_id, p.id)) {
        throw new BankError(409, "TBC_PAYMENT_TAKEN", "That TBC payment already belongs to another payment");
      }
      return outcome === "held" ? transition(p, "held", { tbc_pay_id }) : transition(p, "declined", { reasons: ["PAYMENT_DECLINED"] });
    });
    placeOrder(next);
    return { state: next.state };
  }

  // An analyst's outcome for a payment in doubt (POST /api/payments/:id/reconcile). It names TBC's payment,
  // and TBC's own record has to agree: same amount, GEL, and the status the analyst claims. Without that
  // record the payment stays unknown and keeps its reservation, since TBC may still hold the money.
  async function reconcileChecked(paymentId: string, body: unknown) {
    const { outcome, tbc_pay_id } = parseReconcile(body);
    const p = getPayment(paymentId);
    if (!p) throw new BankError(404, "NOT_FOUND", "Unknown payment");
    if (p.state !== "unknown") return reconcile(paymentId, body); // refused there, with its audit event
    if (!tbc_pay_id) throw new BankError(400, "INVALID_REQUEST", "Name TBC's payment id: only TBC's record settles a payment in doubt");
    let record;
    try {
      record = await rail.details(tbc_pay_id);
    } catch {
      throw new BankError(502, "RAIL_UNAVAILABLE", "Couldn't read that payment at TBC. Nothing changed; try again");
    }
    if (!record) throw new BankError(409, "RECORD_MISMATCH", "TBC has no payment with that id");
    if (record.tbc_pay_id !== tbc_pay_id) throw new BankError(409, "RECORD_MISMATCH", "Provider returned a different payment");
    const verdict = judgeHold(record, { payment_id: p.id, amount_tetri: p.amount_tetri });
    if (verdict.outcome !== outcome) {
      throw new BankError(409, "RECORD_MISMATCH", `TBC's record doesn't show ${outcome}: ${verdict.outcome === "open" ? verdict.reason : verdict.outcome}`);
    }
    return reconcile(paymentId, body);
  }

  // A crash after "submitting" leaves the outcome unknown: keep the reservation, reconcile later.
  function recover() {
    inTx(() => {
      for (const p of db.prepare("SELECT * FROM payments WHERE state = 'submitting'").all() as PaymentRow[]) transition(p, "unknown");
    });
  }

  function flagShop(shop_id: string, reason: string) {
    inTx(() => {
      db.prepare("INSERT OR REPLACE INTO flagged_shops (shop_id, reason, at) VALUES (?, ?, ?)").run(shop_id, reason.slice(0, 200), iso());
      audit("filter.flagged", shop_id, ["SHOP_FLAGGED"], { reason: reason.slice(0, 200) });
    });
  }

  function unflagShop(shop_id: string) {
    if (!(SHOP_IDS as readonly string[]).includes(shop_id)) throw new BankError(404, "NOT_FOUND", "Unknown shop");
    inTx(() => {
      db.prepare("DELETE FROM flagged_shops WHERE shop_id = ?").run(shop_id);
      audit("shop.unflagged", shop_id);
    });
    return { ok: true };
  }

  // GET /api/shops: every shop and its flag, so the console doesn't depend on the feed's last 50 events.
  function listShops() {
    const flags = new Map((db.prepare("SELECT shop_id, reason, at FROM flagged_shops").all() as { shop_id: string; reason: string; at: string }[])
      .map(f => [f.shop_id, { at: f.at, reason: f.reason }]));
    return SHOP_IDS.map(shop_id => ({ shop_id, flagged: flags.get(shop_id) ?? null }));
  }

  const receiptHashes = (from_seq: number, to_seq: number) =>
    (db.prepare("SELECT signed FROM receipts WHERE seq BETWEEN ? AND ? ORDER BY seq").all(from_seq, to_seq) as { signed: string }[])
      .map(r => hashOf(JSON.parse(r.signed)));

  // Seals every receipt written since the last seal: one Merkle root of their hashes, written to Solana devnet.
  // Nothing is stored until the chain confirms, so a failed write is simply tried again with the next batch.
  let sealing = false;
  async function sealNow() {
    if (!deps.chain || sealing) return undefined;
    sealing = true;
    try {
      const after = (db.prepare("SELECT COALESCE(MAX(to_seq), 0) AS n FROM seals").get() as { n: number }).n;
      const to_seq = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM receipts").get() as { n: number }).n;
      if (to_seq <= after) return undefined;
      const from_seq = after + 1;
      const merkle_root = merkleRoot(receiptHashes(from_seq, to_seq));
      const solana_tx = await deps.chain.write(sealMemo(from_seq, to_seq, merkle_root));
      inTx(() => {
        db.prepare("INSERT INTO seals (from_seq, to_seq, merkle_root, solana_tx, at) VALUES (?, ?, ?, ?, ?)").run(from_seq, to_seq, merkle_root, solana_tx, iso());
        audit("seal.written", solana_tx, undefined, { from_seq, to_seq, merkle_root });
      });
      return { from_seq, to_seq, merkle_root, solana_tx };
    } finally {
      sealing = false;
    }
  }

  // GET /api/receipts/:id/verify: rebuild the receipt's batch from the database and compare its root with the
  // memo on Solana. A receipt changed, added or removed since the seal gives another root, so ok is false.
  async function verifyReceipt(receiptId: string) {
    const r = db.prepare("SELECT seq FROM receipts WHERE id = ?").get(receiptId) as { seq: number } | undefined;
    if (!r) throw new BankError(404, "NOT_FOUND", "Unknown receipt");
    const s = db.prepare("SELECT * FROM seals WHERE from_seq <= ? AND to_seq >= ?").get(r.seq, r.seq) as
      { from_seq: number; to_seq: number; merkle_root: string; solana_tx: string } | undefined;
    if (!s || !deps.chain) return { ok: false, merkle_root: null, solana_tx: null, seal: "pending" as const };
    let onChain;
    try {
      onChain = await deps.chain.read(s.solana_tx);
    } catch {
      throw new BankError(502, "CHAIN_UNAVAILABLE", "Couldn't read Solana devnet. Try again");
    }
    const hashes = receiptHashes(s.from_seq, s.to_seq);
    const ok = hashes.length === s.to_seq - s.from_seq + 1 && onChain?.memo === sealMemo(s.from_seq, s.to_seq, merkleRoot(hashes));
    return { ok, merkle_root: s.merkle_root, solana_tx: s.solana_tx, seal: onChain?.finalized ? "finalized" as const : "pending" as const };
  }

  type DisputeRow = { id: string; payment_id: string; text: string; json: string; created_at: string };
  const disputeOf = (id: string) => db.prepare("SELECT * FROM disputes WHERE id = ?").get(id) as DisputeRow | undefined;
  const bankPublicKey = createPublicKey(bankPrivateKey);

  // The evidence for a dispute, read in plain code: the rule, the cart, receipts, delivery events and the Solana seal.
  // Toka's Claude dispute agent (src/ai/) can use the same reads as tools; the outcome stays the table's (disputes.ts).
  async function gatherDispute(p: PaymentRow): Promise<{ facts: DisputeFacts; evidence: string[]; reads: DisputeReads }> {
    const { rule, rule_hash } = ruleOf(getKey(p.key_id)!);
    const cart = JSON.parse(p.cart_json!) as Cart;
    const receipts = (db.prepare("SELECT signed FROM receipts WHERE payment_id = ? ORDER BY seq").all(p.id) as { signed: string }[])
      .map(r => JSON.parse(r.signed) as Signed<Receipt>);
    const deliveries = (db.prepare("SELECT hash, signed FROM delivery_events WHERE payment_id = ? ORDER BY received_at, rowid").all(p.id) as
      { hash: string; signed: string }[]).map(d => ({ hash: d.hash, signed: JSON.parse(d.signed) as Signed<DeliveryEvent> }));
    const approval = approvalOf(p.id);
    const approved = !!approval?.approved_at && (JSON.parse(approval.grant_json) as ApprovalGrant).cart_hash === p.cart_hash;

    const signatures_ok = hashOf(rule) === rule_hash && hashOf(cart) === p.cart_hash && receipts.at(-1)?.payload.state === p.state
      && receipts.every(r => r.signer === "bank" && verify(r, "qedi/receipt/v1", bankPublicKey) && r.payload.payment_id === p.id
        && r.payload.cart_hash === p.cart_hash && r.payload.rule_hash === rule_hash && r.payload.amount_tetri === p.amount_tetri)
      && deliveries.every(d => d.signed.signer === p.shop_id && d.signed.payload.payment_id === p.id
        && verify(d.signed, "qedi/delivery/v1", shopPublicKey(p.shop_id!)));

    // The worst answer across the payment's receipts decides.
    const ORDER: DisputeFacts["seal"][] = ["matches", "pending", "unreadable", "mismatch"];
    let seal: DisputeFacts["seal"] = "matches";
    const txs = new Set<string>();
    for (const r of receipts) {
      let found: DisputeFacts["seal"];
      try {
        const v = await verifyReceipt(r.payload.id);
        if (v.solana_tx) txs.add(v.solana_tx);
        found = !v.merkle_root ? "pending" : v.ok ? "matches" : "mismatch";
      } catch {
        found = "unreadable";
      }
      if (ORDER.indexOf(found) > ORDER.indexOf(seal)) seal = found;
    }

    // ponytail: budgets and the task cap aren't re-checked, since they depend on every payment before this one. Replay the ledger if disputes need it.
    const outside_rule: ReasonCode[] = [...ruleReasons(rule, cart)];
    if (!(Date.parse(p.created_at) < Date.parse(rule.expires_at))) outside_rule.push("KEY_EXPIRED");
    if (cart.delivery_ref !== DELIVERY_REF) outside_rule.push("DELIVERY_MISMATCH");
    if (p.amount_tetri !== cart.total_tetri || cart.total_tetri !== subtotal(cart) + cart.fees_tetri) outside_rule.push("AMOUNT_MISMATCH");

    const facts: DisputeFacts = { signatures_ok, seal, outside_rule, approved, deliveries: deliveries.map(d => d.signed.payload.kind) };
    const evidence = [
      rule.id, `rule_hash:${rule_hash}`, cart.id, `cart_hash:${p.cart_hash}`, ...(approved ? [approval!.id] : []),
      ...receipts.map(r => r.payload.id), ...deliveries.map(d => `delivery:${d.signed.payload.kind}:${d.hash}`),
      ...[...txs].map(tx => `solana_tx:${tx}`),
    ];
    // The same records, for the dispute agent's tools.
    const reads: DisputeReads = {
      rule: async () => rule,
      cart: async () => cart,
      receipts: async () => receipts.map(r => r.payload),
      deliveries: async () => deliveries.map(d => ({ hash: d.hash, event: d.signed.payload })),
      verifySeal: receipt_id => verifyReceipt(receipt_id),
    };
    return { facts, evidence, reads };
  }

  // The dispute agent writes the reasoning; recommend() has already chosen the outcome. Any failure keeps the code's reasoning.
  async function explain(c: DisputeCase, reads: DisputeReads): Promise<{ reasoning: string; by: "model" | "code" }> {
    if (!deps.explainDispute) return { reasoning: c.why, by: "code" };
    let timer: NodeJS.Timeout | undefined;
    try {
      const r = await Promise.race([
        deps.explainDispute(c, reads),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), EXPLAIN_TIMEOUT_MS); }),
      ]);
      const text = typeof r?.reasoning === "string" ? r.reasoning.trim().slice(0, 4000) : "";
      return text ? { reasoning: text, by: r.by ?? "model" } : { reasoning: c.why, by: "code" };
    } catch (err) {
      console.error(`Dispute agent failed, keeping the table's reasoning: ${(err as Error).message}`);
      return { reasoning: c.why, by: "code" };
    } finally {
      clearTimeout(timer);
    }
  }

  // POST /api/disputes: the customer's complaint about a held or captured payment. The table recommends;
  // nothing moves until an analyst confirms. One dispute per payment.
  async function fileDispute(body: unknown): Promise<DisputeDecision> {
    const parsed = DisputeInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    const { payment_id, text } = parsed.data;
    const p = getPayment(payment_id);
    if (!p) throw new BankError(404, "NOT_FOUND", "Unknown payment");
    if (p.state !== "held" && p.state !== "captured") throw new BankError(409, "NOT_DISPUTABLE", "Only a held or captured payment can be disputed");
    const disputed = () => db.prepare("SELECT 1 FROM disputes WHERE payment_id = ?").get(p.id);
    if (disputed()) throw new BankError(409, "DISPUTE_EXISTS", "This payment already has a dispute");
    const { facts, evidence, reads } = await gatherDispute(p);
    const { outcome, why } = recommend(facts);
    const { reasoning, by } = await explain({ payment_id: p.id, complaint: text, outcome, why, facts, evidence }, reads);
    const pendingSeal = facts.seal === "pending" ? " The receipts aren't sealed on Solana yet, so only the bank's signatures vouch for them." : "";
    const d: DisputeDecision = { id: newId("disp"), payment_id: p.id, outcome, status: "recommended", reasoning: reasoning + pendingSeal, evidence };
    return inTx(() => {
      if (disputed()) throw new BankError(409, "DISPUTE_EXISTS", "This payment already has a dispute");
      db.prepare("INSERT INTO disputes (id, payment_id, text, json, created_at) VALUES (?, ?, ?, ?, ?)").run(d.id, p.id, text, JSON.stringify(d), iso());
      audit("dispute.recommended", d.id, undefined, { payment_id: p.id, outcome, reasoning_by: by });
      return d;
    });
  }

  // POST /api/disputes/:id/confirm: the analyst's answer, once. A confirmed refund outcome cancels the hold or
  // refunds the capture at TBC first, so the budget comes back; the dispute closes only once TBC confirms.
  // ponytail: "shop refunds" and "Qedi refunds" both go back through TBC; who bears the cost is settled outside the demo.
  const deciding = new Set<string>();
  async function confirmDispute(disputeId: string, body: unknown): Promise<DisputeDecision> {
    const parsed = ConfirmInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    const { confirm } = parsed.data;
    const row = disputeOf(disputeId);
    if (!row) throw new BankError(404, "NOT_FOUND", "Unknown dispute");
    const d = JSON.parse(row.json) as DisputeDecision;
    if (d.status !== "recommended" || deciding.has(d.id)) throw new BankError(409, "DISPUTE_CLOSED", "This dispute was already answered");
    deciding.add(d.id);
    try {
      if (confirm && (d.outcome === "shop_refunds" || d.outcome === "operator_error")) {
        const p = getPayment(d.payment_id)!;
        if (p.state === "held") await changeHold(p.id, "cancel");
        else if (p.state === "captured") await changeHold(p.id, "refund");
        // released or refunded meanwhile: the money is already back
      }
      return inTx(() => {
        const next: DisputeDecision = { ...d, status: confirm ? "confirmed" : "rejected" };
        db.prepare("UPDATE disputes SET json = ? WHERE id = ?").run(JSON.stringify(next), d.id);
        audit("dispute.confirmed", d.id, undefined, { payment_id: d.payment_id, outcome: d.outcome, status: next.status });
        return next;
      });
    } finally {
      deciding.delete(d.id);
    }
  }

  // GET /api/disputes: the console's queue, newest first, with the customer's words.
  function listDisputes() {
    return (db.prepare("SELECT * FROM disputes ORDER BY created_at DESC, rowid DESC").all() as DisputeRow[])
      .map(r => ({ ...JSON.parse(r.json) as DisputeDecision, text: r.text, created_at: r.created_at }));
  }

  const maskRule =(rule: Rule): Rule => rule.funding.kind === "tbc_saved_card"
    ? { ...rule, funding: { ...rule.funding, rec_id: "…" + rule.funding.rec_id.slice(-4) } }
    : rule;

  const noSavedCard = () => new BankError(409, "NO_SAVED_CARD", "Save a card first: there's no card for this rule to pay with");

  function fundingOf(requested: Rule["funding"]): Rule["funding"] {
    if (deps.savedCard) return { kind: "tbc_saved_card", ...deps.savedCard };
    // The browser only ever has the card masked. With no saved card to put back, TBC would get "…1234".
    if (requested.kind === "tbc_saved_card" && requested.rec_id.startsWith("…")) throw noSavedCard();
    return requested;
  }

  // POST /api/rules/draft. The model proposes; code builds the rule on the saved card and writes the summary.
  // The hash covers the full card; the browser gets it masked, and POST /api/rules puts the card back.
  async function draft(body: unknown) {
    if (!deps.savedCard) throw noSavedCard();
    const parsed = DraftInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    let result;
    try {
      result = await draftRule(parsed.data.text, deps.ruleModel ?? claudeRuleModel(), now());
    } catch (err) {
      console.error(err);
      throw new BankError(503, "MODEL_UNAVAILABLE", "The rule converter isn't available right now");
    }
    if ("needs_clarification" in result) return result;
    const rule: Rule = { ...result.rule, funding: fundingOf(result.rule.funding) };
    return { rule: maskRule(rule), summary: summarize(rule), rule_hash: hashOf(rule) };
  }

  function listRules() {
    const rows = db.prepare(`SELECT r.json, r.summary, r.rule_hash, k.id AS key_id, k.status, k.agent_id
      FROM rules r JOIN keys k ON k.rule_id = r.id ORDER BY r.created_at DESC`).all() as
      { json: string; summary: string; rule_hash: string; key_id: string; status: string; agent_id: string }[];
    return rows.map(r => {
      const rule = JSON.parse(r.json) as Rule;
      const task = r.status === "active" ? taskView(r.key_id) : undefined;
      return {
        rule: maskRule(rule), summary: r.summary, rule_hash: r.rule_hash, key: { id: r.key_id, status: r.status, agent_id: r.agent_id },
        remaining: remaining(rule), ...(task ? { task } : {}),
      };
    });
  }

  // The current task cap on a key, as the agent and the customer see it. Undefined when there's none or it expired.
  function taskView(keyId: string) {
    const t = taskOf(keyId, now());
    return t && {
      max_tetri: t.task.max_tetri, remaining_tetri: Math.max(0, t.task.max_tetri - t.used),
      ...(t.task.categories ? { categories: t.task.categories } : {}), expires_at: t.task.expires_at,
    };
  }

  function listPayments() {
    const deliveries = new Map<string, Signed<DeliveryEvent>[]>();
    for (const d of db.prepare("SELECT payment_id, signed FROM delivery_events ORDER BY received_at, rowid").all() as { payment_id: string; signed: string }[]) {
      deliveries.set(d.payment_id, [...(deliveries.get(d.payment_id) ?? []), JSON.parse(d.signed) as Signed<DeliveryEvent>]);
    }
    const receipts = new Map<string, Signed<Receipt>[]>();
    for (const r of db.prepare("SELECT payment_id, signed FROM receipts ORDER BY seq").all() as { payment_id: string; signed: string }[]) {
      receipts.set(r.payment_id, [...(receipts.get(r.payment_id) ?? []), JSON.parse(r.signed) as Signed<Receipt>]);
    }
    const approvals = new Map((db.prepare("SELECT payment_id, id FROM approvals").all() as { payment_id: string; id: string }[]).map(a => [a.payment_id, a.id]));
    return (db.prepare("SELECT * FROM payments ORDER BY created_at DESC, rowid DESC").all() as PaymentRow[]).map(p => ({
      id: p.id, key_id: p.key_id, rule_id: p.rule_id, state: p.state, reasons: JSON.parse(p.reasons) as ReasonCode[],
      amount_tetri: p.amount_tetri, refunded_tetri: p.refunded_tetri, shop_id: p.shop_id,
      cart: p.cart_json ? JSON.parse(p.cart_json) as Cart : null, tbc_pay_id: p.tbc_pay_id, rail: rail.label,
      ...(approvals.has(p.id) ? { approval_id: approvals.get(p.id) } : {}),
      created_at: p.created_at, updated_at: p.updated_at, receipts: receipts.get(p.id) ?? [], deliveries: deliveries.get(p.id) ?? [],
    }));
  }

  function limits(keyId: string) {
    const key = getKey(keyId);
    if (!key) throw new BankError(401, "KEY_UNKNOWN", "Unknown agent key");
    const { rule } = ruleOf(key);
    const summary = (db.prepare("SELECT summary FROM rules WHERE id = ?").get(rule.id) as { summary: string }).summary;
    const task = taskView(key.id);
    return { summary, remaining: remaining(rule), shops: rule.shops.filter(s => !isFlagged(s)), expires_at: rule.expires_at, ...(task ? { task } : {}) };
  }

  // POST /api/tasks: the customer's cap for one task, on their active key. It only narrows the rule, so no passkey.
  // A new task replaces the last one and counts from zero.
  function setTask(body: unknown) {
    const parsed = TaskInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    const { max_tetri, categories, expires_at } = parsed.data;
    if (!(Date.parse(expires_at) > now().getTime())) throw new BankError(400, "INVALID_REQUEST", "expires_at must be in the future");
    inTx(() => {
      const key = db.prepare("SELECT * FROM keys WHERE customer_id = ? AND status = 'active'").get(CUSTOMER_ID) as KeyRow | undefined;
      if (!key) throw new BankError(409, "NO_ACTIVE_KEY", "There's no active agent key to set a task for");
      const task: TaskCap = { key_id: key.id, max_tetri, ...(categories ? { categories } : {}), expires_at };
      const { n } = db.prepare("SELECT COALESCE(MAX(rowid), 0) AS n FROM payments").get() as { n: number };
      db.prepare("INSERT OR REPLACE INTO tasks (key_id, json, after_rowid) VALUES (?, ?, ?)").run(key.id, JSON.stringify(task), n);
      audit("task.set", key.id, undefined, { max_tetri, ...(categories ? { categories } : {}), expires_at });
    });
    return { ok: true };
  }

  // The shop-data filter's memory: a listing's fingerprint → the filter's reason if it flagged it, "" if clean.
  // A shop is flagged only on a fresh verdict, so an analyst's unflag holds until the listing changes.
  // ponytail: in memory, so a restart screens again and re-flags a cleared shop; store clearances with the flag if that matters.
  const screened = new Map<string, string>();

  /** Screens a shop's search results. True: the shop was just flagged, and its results must not reach the agent. */
  async function flaggedByFilter(shop_id: string, products: Product[]): Promise<boolean> {
    const filter = deps.shopFilter ?? "off";
    if (filter === "off") return false;
    const fp = (p: Product) => hashOf({ shop_id, product_id: p.product_id, name: p.name, description: p.description });
    const fresh = products.filter(p => !screened.has(fp(p)));
    if (!fresh.length) return false;
    const v = await screenShop(shop_id, fresh.map(p => ({ product_id: p.product_id, name: p.name, description: p.description })),
      filter === "rules" ? undefined : filter);
    if (!v.flag) {
      // A failed model call isn't remembered, so the next search asks again; the rules found nothing either way.
      if (v.model_error) console.warn(`Shop filter model failed on ${shop_id}: ${v.model_error}`);
      else for (const p of fresh) screened.set(fp(p), "");
      return false;
    }
    const hit = new Set(v.product_ids.length ? v.product_ids : fresh.map(p => p.product_id));
    for (const p of fresh) screened.set(fp(p), hit.has(p.product_id) ? v.reason : "");
    flagShop(shop_id, v.reason);
    return true;
  }

  async function searchProducts(keyId: string, q: { query: string; category?: Category; max_price_tetri?: number }) {
    const { rule } = activeKey(keyId);
    const found = await Promise.allSettled(rule.shops.filter(s => !isFlagged(s)).map(async shop_id => {
      const products = await shops.searchProducts(shop_id, q.query, q.category);
      // A flagged shop drops out of search, and SHOP_FLAGGED declines any payment to it. A filter crash drops it too (fail safe).
      if (await flaggedByFilter(shop_id, products)) return [];
      return products.map(p => ({
        shop_id, product_id: p.product_id, name: p.name, category: p.category,
        price_tetri: p.price_tetri, in_stock: p.in_stock, untrusted_text: p.description,
      }));
    }));
    const results = found.flatMap(r => r.status === "fulfilled" ? r.value : [])
      .filter(p => rule.categories.includes(p.category) && (q.max_price_tetri === undefined || p.price_tetri <= q.max_price_tetri));
    return { results };
  }

  async function createCart(keyId: string, shop_id: string, items: { product_id: string; qty: number }[]) {
    const { rule } = activeKey(keyId);
    if (!rule.shops.includes(shop_id)) throw new BankError(403, "SHOP_NOT_ALLOWED", "This shop isn't allowed by the rule");
    if (isFlagged(shop_id)) throw new BankError(403, "SHOP_FLAGGED", "This shop is flagged");
    return shops.createCheckout(shop_id, items, DELIVERY_REF); // the customer's address comes from the bank, never the agent
  }

  function paymentStatus(keyId: string, paymentId: string) {
    const p = getPayment(paymentId);
    if (!p || p.key_id !== keyId) throw new BankError(404, "NOT_FOUND", "Unknown payment");
    return { payment_id: p.id, state: p.state, reasons: JSON.parse(p.reasons) as ReasonCode[] };
  }

  function recentEvents(limit = 50): AuditEvent[] {
    const rows = db.prepare("SELECT * FROM audit_events ORDER BY rowid DESC LIMIT ?").all(limit) as
      { id: string; at: string; kind: AuditEvent["kind"]; subject_id: string; reasons: string | null; data: string | null }[];
    return rows.reverse().map(r => ({
      id: r.id, at: r.at, kind: r.kind, subject_id: r.subject_id,
      ...(r.reasons ? { reasons: JSON.parse(r.reasons) as ReasonCode[] } : {}),
      ...(r.data ? { data: JSON.parse(r.data) as Record<string, unknown> } : {}),
    }));
  }

  const keyForSecret = (secret: string) => db.prepare("SELECT * FROM keys WHERE secret_hash = ?").get(sha256Hex(secret)) as KeyRow | undefined;
  const onEvent = (listener: (e: AuditEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

  // WebAuthn routes. An approval's challenge can only be issued for the grant of an approval that's waiting.
  // A passkey is added only from a session that signed in within the last 5 minutes, to that session's account.
  const webauthn = {
    async registerOptions(s: Session | undefined) {
      return passkeys.registerOptions(sessions.requireFresh(s));
    },
    async registerVerify(s: Session | undefined, body: unknown) {
      const owner = sessions.requireFresh(s);
      const added = await passkeys.registerVerify(body, owner);
      inTx(() => audit("passkey.added", owner.customer_id, undefined, { signed_in_with: owner.method }));
      return added;
    },
    signOptions: (body: unknown) => passkeys.signOptions(body, hash => listApprovals().some(a => hashOf(a.grant) === hash)),
  };

  // Customer sign-in (prototype, not in AGENTS.md §5 yet). Sessions carry no secrets in audit events.
  const account = {
    find: sessions.find,
    status(s?: Session) {
      return s
        ? { signed_in: true as const, customer_id: s.customer_id, method: s.method, fresh_until: sessions.freshUntil(s), passkeys: passkeys.count(s.customer_id) }
        : { signed_in: false as const };
    },
    // MOCK: one button signs in the demo customer. Real: the bank's own sign-in (or TBC ID, PLAN.md §6).
    demoSignIn() {
      return inTx(() => {
        const started = sessions.start(CUSTOMER_ID, "demo");
        audit("session.started", CUSTOMER_ID, undefined, { method: "demo" });
        return started;
      });
    },
    passkeyOptions: () => passkeys.loginOptions(),
    /** Verifies the assertion, spends its challenge and starts a session for the credential's account, in one transaction. */
    async passkeySignIn(assertion: unknown) {
      const checked = await passkeys.loginCheck(assertion);
      return inTx(() => {
        passkeys.use(checked, checked.credential_id, "sign-in");
        const started = sessions.start(checked.customer_id, "passkey", checked.credential_id);
        audit("session.started", checked.customer_id, undefined, { method: "passkey" });
        return started;
      });
    },
    signOut(token?: string) {
      inTx(() => {
        const ended = sessions.end(token);
        if (ended) audit("session.ended", ended.customer_id, undefined, { method: ended.method });
      });
      return { ok: true };
    },
  };

  recover();

  return {
    draft, createRule, confirmRule, listRules, listApprovals, answerApproval, revokeKey, keyForSecret, limits, setTask, searchProducts, createCart,
    requestPayment, reserve, submit, paymentStatus, reconcile, reconcileChecked, listPayments,
    cancelHold: (paymentId: string) => changeHold(paymentId, "cancel"), shopEvent, webauthn, account,
    flagShop, unflagShop, listShops, sealNow, verifyReceipt, fileDispute, confirmDispute, listDisputes, onEvent, recentEvents,
  };
}
