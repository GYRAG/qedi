// MOCK: the whole bank layer and demo agent, in browser memory, with Georgian demo data.
// Real: services/bank on :4000 (B) and services/agent on :4200 (A), used when VITE_QEDI_API=live.
// Nothing here is a real payment check. It only lets the customer app run before the other
// services exist, and it resets on every page reload.

import { formatGel, type AuditEvent, type Cart, type CartItem, type Decision, type DisputeDecision, type PaymentState, type ReasonCode, type Receipt, type Rule, type Signed } from "@qedi/shared";
import { categoryName } from "../strings";
import { ApiError, type ApprovalView, type ChatEvent, type DisputeView, type PaymentView, type QediApi, type RuleView, type SavedCard, type TaskInput } from "./types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Item = [name: string, category: CartItem["category"], qty: number, unitPriceTetri: number];

// MOCK: the rule summary, written here in the bank's format. Real: services/bank/src/summary.ts
// writes it from the validated rule, and the customer confirms exactly that text.
export function mockSummary(rule: Rule): string {
  const per = rule.period ? (rule.period.kind === "week" ? "კვირაში" : "თვეში") : "";
  const parts: string[] = [];
  if (rule.period) parts.push(`${per} ${formatGel(rule.period.budget_tetri)}`);
  if (rule.total_budget_tetri !== undefined) parts.push(`სულ ${formatGel(rule.total_budget_tetri)}`);
  if (rule.per_order_max_tetri !== undefined) parts.push(`შეკვეთაზე მაქსიმუმ ${formatGel(rule.per_order_max_tetri)}`);
  parts.push(`კატეგორიები: ${rule.categories.map((c) => categoryName[c]).join(", ")}`);
  parts.push(`მაღაზიები: ${rule.shops.join(", ")}`);
  parts.push(`მოქმედებს ${new Date(Date.parse(rule.expires_at) + 4 * HOUR).toISOString().slice(0, 10)}-მდე`);
  parts.push(rule.over_limit === "ask" ? "ლიმიტის გადაჭარბებისას შეგეკითხებით" : "ლიმიტის გადაჭარბებისას გადახდა უარყოფილია");
  return parts.join(" · ");
}

export interface MockOptions {
  now?: () => Date;
  /** Simulated network delay in ms. */
  delay?: number;
}

export function createMockApi({ now = () => new Date(), delay = 200 }: MockOptions = {}): QediApi {
  const t0 = now().getTime();
  const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();
  const nowIso = () => now().toISOString();
  let counter = 0;
  const id = (prefix: string) => `${prefix}_mock_${++counter}`;
  let seq = 0;

  const signed = <T>(domain: Signed<T>["domain"], signer: string, payload: T): Signed<T> => ({
    domain,
    payload,
    signer,
    sig: "MOCK",
  });

  const cart = (shopId: string, items: Item[], feesTetri: number, expiresAt: string): Signed<Cart> => {
    const cartItems = items.map(([name, category, qty, unit]) => ({
      product_id: `prod_${name}`,
      name,
      category,
      qty,
      unit_price_tetri: unit,
    }));
    const total = cartItems.reduce((sum, i) => sum + i.qty * i.unit_price_tetri, 0) + feesTetri;
    return signed("qedi/cart/v1", shopId, {
      id: id("cart"),
      shop_id: shopId,
      items: cartItems,
      fees_tetri: feesTetri,
      total_tetri: total,
      currency: "GEL",
      delivery_ref: "addr_demo_home",
      expires_at: expiresAt,
    });
  };

  const receipt = (p: PaymentView, state: PaymentState, at: string): Signed<Receipt> =>
    signed("qedi/receipt/v1", "bank", {
      id: id("rcpt"),
      seq: ++seq,
      payment_id: p.id,
      rule_hash: "mock_rule_hash",
      cart_hash: `mock_hash_${p.cart?.id}`,
      ...(p.approval_id ? { approval_id: p.approval_id } : {}),
      amount_tetri: p.amount_tetri,
      ...(p.refunded_tetri ? { refunded_tetri: p.refunded_tetri } : {}),
      state,
      tbc_pay_id: `sim_${p.id}`,
      at,
    });

  // The shop-signed carts, by cart id, for approvals (the payment list carries the plain cart).
  const signedCarts = new Map<string, Signed<Cart>>();

  const payment = (
    shopId: string,
    items: Item[],
    feesTetri: number,
    state: PaymentState,
    createdOffset: number,
    extra: Partial<PaymentView> = {},
    receiptStates: PaymentState[] = [],
  ): PaymentView => {
    const c = cart(shopId, items, feesTetri, iso(createdOffset + 10 * MIN));
    signedCarts.set(c.payload.id, c);
    const p: PaymentView = {
      id: id("pay"),
      state,
      reasons: [],
      shop_id: shopId,
      cart: c.payload,
      amount_tetri: c.payload.total_tetri,
      refunded_tetri: 0,
      tbc_pay_id: null,
      rail: "simulator",
      created_at: iso(createdOffset),
      updated_at: iso(createdOffset + 5 * MIN),
      receipts: [],
      ...extra,
    };
    p.receipts = receiptStates.map((s, i) => receipt(p, s, iso(createdOffset + (i + 1) * MIN)));
    return p;
  };

  // ---- seed state ---------------------------------------------------------------------------

  let cards: SavedCard[] = [{ rec_id: "rec_••••a91f", masked: "•••• 4417" }];

  const makeRule = (createdOffset: number): Rule => ({
    id: id("rule"),
    customer_id: "cus_demo",
    funding: { kind: "tbc_saved_card", rec_id: cards[0]?.rec_id ?? "rec_••••", masked: cards[0]?.masked ?? "••••" },
    period: { kind: "month", budget_tetri: 30_000 },
    per_order_max_tetri: 10_000,
    categories: ["food", "pharmacy"],
    shops: ["shop_a", "shop_b", "shop_c"],
    expires_at: iso(createdOffset + 30 * DAY),
    over_limit: "ask",
    created_at: iso(createdOffset),
  });

  const seeded = makeRule(-7 * DAY);
  let rule: RuleView | null = {
    rule: seeded,
    rule_hash: "mock_rule_hash",
    summary: mockSummary(seeded),
    key: { id: "key_mock_demo", agent_id: "agent_demo", status: "active" },
    remaining: {},
  };

  const payments: PaymentView[] = [
    payment(
      "shop_b",
      [["ბანანი, 1 კგ", "food", 1, 600], ["იოგურტი", "food", 4, 300], ["კარაქი", "food", 1, 950], ["თაფლი", "food", 1, 750]],
      0,
      "refunded",
      -6 * DAY,
      { refunded_tetri: 1_200 },
      ["held", "captured", "refunded"],
    ),
    payment(
      "shop_c",
      [["ყავა მარცვლად, 1 კგ", "food", 2, 4_200], ["შოკოლადი", "food", 10, 350], ["ჩაი", "food", 3, 500]],
      600,
      "declined",
      -4 * DAY,
      { reasons: ["CUSTOMER_DECLINED"], approval_id: "appr_mock_old" },
      ["declined"],
    ),
    payment(
      "shop_a",
      [["პური", "food", 2, 150], ["რძე, 1 ლ", "food", 2, 390], ["იმერული ყველი, 1 კგ", "food", 1, 1_650],
        ["ქათამი, 1 კგ", "food", 1, 1_290], ["ბრინჯი", "food", 2, 490], ["მზესუმზირის ზეთი", "food", 1, 800]],
      0,
      "captured",
      -3 * DAY,
      {},
      ["held", "captured"],
    ),
    payment(
      "shop_a",
      [["საქონლის ხორცი, 1 კგ", "food", 1, 2_600]],
      500,
      "declined",
      -2 * DAY,
      { reasons: ["PAYMENT_DECLINED"] },
      ["declined"],
    ),
    payment(
      "shop_b",
      [["პარაცეტამოლი", "pharmacy", 1, 350], ["ვიტამინი C", "pharmacy", 1, 1_450], ["ბინტი", "pharmacy", 2, 275], ["ყავა", "food", 1, 1_900]],
      0,
      "held",
      -1 * DAY,
      {},
      ["held"],
    ),
    payment(
      "shop_c",
      [["მაკარონი", "food", 2, 320], ["პომიდორი, 1 კგ", "food", 1, 560], ["ხაჭო", "food", 2, 450]],
      200,
      "unknown",
      -2 * HOUR,
      {},
      ["reserved", "submitting", "unknown"],
    ),
  ];

  // The refunded payment's dispute, already confirmed by an analyst.
  const refunded = payments[0]!;
  refunded.dispute = {
    id: "disp_mock_1",
    payment_id: refunded.id,
    outcome: "shop_refunds",
    status: "confirmed",
    reasoning: "იოგურტის ნაცვლად სხვა პროდუქტი მოვიდა. მიწოდების ჩანაწერი ამას ადასტურებს, ამიტომ მაღაზია აბრუნებს 12 ₾-ს.",
    evidence: [refunded.cart!.id, ...refunded.receipts.map((r) => r.payload.id), "evt_mock_wrong_item"],
  };

  // MOCK: the analyst's dispute queue. Real: GET /api/disputes (services/bank), one dispute per payment.
  const captured = payments[2]!;
  captured.dispute = {
    id: "disp_mock_2",
    payment_id: captured.id,
    outcome: "shop_refunds",
    status: "recommended",
    reasoning: "მაღაზიისგან მიწოდების დადასტურება არ არის, ამიტომ რეკომენდაციაა, რომ მაღაზიამ თანხა დააბრუნოს.",
    evidence: [captured.cart!.id, ...captured.receipts.map((r) => r.payload.id)],
  };
  const disputes: DisputeView[] = [
    { ...captured.dispute, text: "შეკვეთა არ მოსულა, კურიერმა არ დარეკა.", created_at: iso(-40 * MIN) },
    { ...refunded.dispute, text: "იოგურტის ნაცვლად სხვა რამ მომიტანეს.", created_at: iso(-2 * DAY) },
  ];

  // MOCK: the shops' flags. Real: GET /api/shops. Shop C's listing hid an instruction for the agent (PLAN.md §10).
  const flags = new Map([["shop_c", { at: iso(-3 * HOUR), reason: "აღწერაში აგენტისთვის დამალული ინსტრუქცია იყო" }]]);

  // The 96 ₾ basket that delivery turned into 104 ₾: waiting for the customer.
  const pending = payment(
    "shop_b",
    [["საქონლის ხორცი, 1 კგ", "food", 1, 2_800], ["ქათამი, 1 კგ", "food", 2, 1_290], ["სულგუნი", "food", 1, 1_750],
      ["ბოსტნეულის ნაკრები", "food", 1, 1_080], ["პური", "food", 4, 150], ["რძე, 1 ლ", "food", 1, 390], ["კვერცხი, 10 ც", "food", 1, 400]],
    800,
    "pending_approval",
    -1 * MIN,
  );
  payments.push(pending);

  let approvals: ApprovalView[] = [approvalFor(pending)];

  function approvalFor(p: PaymentView): ApprovalView {
    const apprId = id("appr");
    p.approval_id = apprId;
    return {
      id: apprId,
      payment_id: p.id,
      cart: signedCarts.get(p.cart!.id)!,
      grant: {
        cart_hash: `mock_hash_${p.cart!.id}`,
        rule_hash: "mock_rule_hash",
        key_id: rule?.key?.id ?? "key_mock_demo",
        amount_tetri: p.amount_tetri,
        expires_at: p.cart!.expires_at,
      },
      reasons: ["OVER_PER_ORDER"],
    };
  }

  // ---- helpers ------------------------------------------------------------------------------

  // MOCK budget math for display only. Real: the bank's ledger (B), in one transaction.
  const held = (p: PaymentView): number =>
    p.state === "reserved" || p.state === "submitting" || p.state === "unknown" || p.state === "held" ? p.amount_tetri : 0;
  const spent = (p: PaymentView): number =>
    p.state === "captured" ? p.amount_tetri : p.state === "refunded" ? p.amount_tetri - (p.refunded_tetri ?? 0) : 0;

  // MOCK: the customer's cap for one task. Real: POST /api/tasks; the bank counts what the key spent since it was set.
  let task: (TaskInput & { key_id: string; set_at: string }) | null = null;
  const taskNow = (): RuleView["task"] => {
    if (!task || task.key_id !== rule?.key?.id || Date.parse(task.expires_at) <= now().getTime()) return undefined;
    const since = task.set_at;
    const used = payments.filter((p) => p.created_at > since).reduce((sum, p) => sum + held(p) + spent(p), 0);
    const { key_id: _key, set_at: _at, ...shown } = task;
    return { ...shown, remaining_tetri: Math.max(0, task.max_tetri - used) };
  };

  const withRemaining = (r: RuleView): RuleView => {
    const current = r.key?.status === "active" ? taskNow() : undefined;
    if (current) r = { ...r, task: current };
    const counted = payments.filter((p) => p.created_at >= r.rule.created_at);
    const usage = {
      held_tetri: counted.reduce((sum, p) => sum + held(p), 0),
      spent_tetri: counted.reduce((sum, p) => sum + spent(p), 0),
    };
    if (!r.rule.period) return { ...r, remaining: {} };
    return {
      ...r,
      remaining: { period_tetri: r.rule.period.budget_tetri - usage.held_tetri - usage.spent_tetri },
      period_usage: usage,
    };
  };

  // MOCK: the bank's audit log, for the console's live feed. Real: GET /api/events (services/bank).
  const events: AuditEvent[] = [];
  const watchers = new Set<(event: AuditEvent) => void>();
  const audit = (kind: AuditEvent["kind"], subject_id: string, at: string, reasons: ReasonCode[] = [], data?: Record<string, unknown>) => {
    const event: AuditEvent = { id: id("evt"), at, kind, subject_id, ...(reasons.length ? { reasons } : {}), ...(data ? { data } : {}) };
    events.push(event);
    watchers.forEach((watch) => watch(structuredClone(event)));
  };
  const seedEvents = () => {
    const seeded = [...payments].sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const [shop, flag] of flags) audit("filter.flagged", shop, flag.at, ["SHOP_FLAGGED"], { reason: flag.reason });
    for (const p of seeded) {
      const states = p.receipts.map((r) => r.payload.state);
      audit("payment.decided", p.id, p.created_at, states[0] === "declined" ? p.reasons : [], {
        shop_id: p.shop_id, amount_tetri: p.amount_tetri, state: states[0] ?? p.state,
      });
      states.forEach((to, i) =>
        audit("payment.state", p.id, p.receipts[i]!.payload.at, to === "declined" ? p.reasons : [], {
          from: i === 0 ? "new" : states[i - 1], to, ...(to === "held" || to === "unknown" || to === "declined" ? { rail: "simulator" } : {}),
        }),
      );
    }
    for (const d of disputes) audit("dispute.recommended", d.id, d.created_at, [], { payment_id: d.payment_id, outcome: d.outcome });
    events.sort((a, b) => a.at.localeCompare(b.at));
  };

  // Like the bank's changeHold: the call to TBC is logged before the state changes.
  const changeHold = (p: PaymentView, kind: "cancel" | "refund") => {
    audit("payment.state", p.id, nowIso(), [], { [kind]: "sending", rail: "simulator" });
    if (kind === "refund") p.refunded_tetri = p.amount_tetri;
    setState(p, kind === "cancel" ? "released" : "refunded");
  };

  const setState = (p: PaymentView, state: PaymentState, reasons: ReasonCode[] = []) => {
    const from = p.state;
    p.state = state;
    p.reasons = reasons;
    p.updated_at = nowIso();
    p.receipts.push(receipt(p, state, p.updated_at));
    audit("payment.state", p.id, p.updated_at, reasons, { from, to: state, rail: "simulator" });
  };

  const find = (paymentId: string): PaymentView => {
    const p = payments.find((x) => x.id === paymentId);
    if (!p) throw new Error(`MOCK: unknown payment ${paymentId}`);
    return p;
  };

  const revoke = () => {
    if (!rule?.key || rule.key.status === "revoked") return;
    rule.key = { ...rule.key, status: "revoked", revoked_at: nowIso() };
    for (const p of payments) {
      if (p.state === "reserved") setState(p, "released", ["KEY_REVOKED"]);
      if (p.state === "pending_approval") setState(p, "declined", ["KEY_REVOKED"]);
    }
    approvals = [];
  };

  const reply = <T>(value: T): Promise<T> =>
    new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), delay));

  // MOCK: a scripted agent turn. Real: services/agent, Claude over the bank's MCP tools, streamed by POST /agent/chat.
  // A budget above the per-order limit asks the customer (Shop A's 104 ₾ basket, as in the demo script);
  // "drop" in the message plays a lost TBC response, so the payment stays unknown.
  let chatBusy = false;
  const weekBasket: Item[] = [
    ["პური", "food", 2, 150], ["რძე, 1 ლ", "food", 2, 390], ["კვერცხი, 10 ც", "food", 1, 400],
    ["ბოსტნეულის ნაკრები", "food", 1, 1_080], ["ქათამი, 1 კგ", "food", 1, 1_290], ["ბრინჯი", "food", 2, 490],
  ];
  const bigBasket: Item[] = [
    ["საქონლის ხორცი, 1 კგ", "food", 1, 2_800], ["ქათამი, 1 კგ", "food", 2, 1_290], ["სულგუნი", "food", 1, 1_750],
    ["ბოსტნეულის ნაკრები", "food", 1, 1_080], ["პური", "food", 4, 150], ["რძე, 1 ლ", "food", 1, 390], ["კვერცხი, 10 ც", "food", 1, 400],
  ];

  async function chatTurn(message: string, emit: (e: ChatEvent) => void, signal?: AbortSignal) {
    const pause = () =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
        setTimeout(resolve, delay * 3);
      });
    const say = async (e: ChatEvent) => {
      await pause();
      emit(e);
    };
    const asked = Number(/(\d+(?:[.,]\d+)?)/.exec(message)?.[1]?.replace(",", ".") ?? "60") * 100;
    const limit = rule?.rule.per_order_max_tetri;
    const over = limit !== undefined && asked > limit;
    const lost = /drop/i.test(message);
    const items = over ? bigBasket : weekBasket;
    const cap = taskNow();

    await say({ type: "step", text: "ვამოწმებ ჩემს ლიმიტებს" });
    await say({ type: "step", text: cap ? `ლიმიტები მიღებულია. ამ დავალებაზე დარჩა ${formatGel(cap.remaining_tetri)}` : "ლიმიტები მიღებულია" });
    for (const query of ["პური", "რძე", "ბოსტნეული"]) await say({ type: "step", text: `ვეძებ: „${query}“` });
    await say({ type: "step", text: `ვქმნი კალათას მაღაზიაში shop_a (${items.length} პოზიცია)` });
    // Like the bank's checks: the cap and its categories are flexible reasons, so the rule's over_limit decides.
    const total = items.reduce((sum, [, , qty, price]) => sum + qty * price, 0) + (over ? 800 : 400);
    const reasons: ReasonCode[] = [
      ...(over ? (["OVER_PER_ORDER"] as const) : []),
      ...(cap?.categories && items.some(([, category]) => !cap.categories!.includes(category)) ? (["CATEGORY_NOT_ALLOWED"] as const) : []),
      ...(cap && total > cap.remaining_tetri ? (["OVER_TASK_BUDGET"] as const) : []),
    ];
    const ask = reasons.length > 0 && rule?.rule.over_limit === "ask";
    const refused = reasons.length > 0 && !ask;
    const p = payment("shop_a", items, over ? 800 : 400, ask ? "pending_approval" : refused ? "declined" : lost ? "unknown" : "held", now().getTime() - t0);
    p.updated_at = p.created_at;
    await say({ type: "step", text: `კალათა მზადაა: ${formatGel(p.amount_tetri)} (მიწოდება ${formatGel(p.cart!.fees_tetri)})` });
    await say({ type: "step", text: "ვთხოვ ბანკს გადახდას" });

    payments.push(p);
    let decision: Decision;
    if (ask) {
      const approval = { ...approvalFor(p), reasons };
      approvals = [...approvals, approval];
      p.receipts = [receipt(p, "pending_approval", p.created_at)];
      decision = { payment_id: p.id, status: "pending_approval", reasons, approval_id: approval.id };
    } else if (refused) {
      p.reasons = reasons;
      p.receipts = [receipt(p, "declined", p.created_at)];
      decision = { payment_id: p.id, status: "declined", reasons };
    } else {
      const states: PaymentState[] = lost ? ["reserved", "submitting", "unknown"] : ["reserved", "submitting", "held"];
      p.receipts = states.map((s) => receipt(p, s, p.created_at));
      decision = { payment_id: p.id, status: lost ? "unknown" : "approved", reasons: [] };
    }
    await say({ type: "decision", text: "ბანკის პასუხი", data: decision });
    await say({
      type: "done",
      text: ask || refused
        ? `კალათა ${formatGel(p.amount_tetri)} ღირს, ეს შენს ლიმიტს აჭარბებს. ${ask ? "ბანკმა შენი დადასტურება მოითხოვა." : "ბანკმა გადახდა უარყო."}`
        : lost
          ? "ბანკის პასუხი ვერ მივიღე. ხელახლა არ ვიხდი: ბანკი შედეგს ამოწმებს."
          : `კვირის საყიდლები შევუკვეთე მაღაზია A-ში, ${formatGel(p.amount_tetri)}. თანხა ბარათზე დაიბლოკა და მიწოდების შემდეგ ჩამოიჭრება.`,
    });
  }
  seedEvents();

  // ---- API ----------------------------------------------------------------------------------

  return {
    mode: "mock",

    listCards: () => reply(cards),

    saveCard() {
      // MOCK: no TBC page. Real: the bank returns TBC's (or the TBC simulator's) save-card page.
      cards = [{ rec_id: "rec_••••c27b", masked: "•••• 4417" }];
      return reply({ approval_url: "" });
    },

    removeCard() {
      const stopped = rule?.key && rule.key.status === "active" ? [rule.key.id] : [];
      revoke();
      cards = [];
      return reply({ ok: true, stopped_keys: stopped });
    },

    draftRule(text) {
      // MOCK: always the same rule. Real: A's rule converter (Claude) drafts it, B's code validates it.
      if (text.trim().length < 12) {
        return reply({ needs_clarification: "რამდენის დახარჯვა შეუძლია აგენტს, რაზე და რა პერიოდში?" });
      }
      const drafted = makeRule(0);
      return reply({ rule: drafted, summary: mockSummary(drafted), rule_hash: "mock_rule_hash" });
    },

    agentIdentity: () => reply({ agent_id: "agent_demo", public_key: "MOCK_PUBLIC_KEY" }),

    // MOCK: no passkey prompt. Real: WebAuthn assertion over the bank's challenge.
    confirmWithPasskey: () => reply({ mock_assertion: true }),

    async createRule({ rule: newRule, agent_id }) {
      // Like services/bank: one active key per customer, so the old key must be revoked first.
      if (rule?.key?.status === "active") throw new ApiError("KEY_EXISTS", "Revoke the active agent key before creating a new rule");
      const keyId = id("key");
      rule = {
        rule: { ...newRule, id: id("rule"), created_at: nowIso() },
        rule_hash: "mock_rule_hash",
        summary: mockSummary(newRule),
        key: { id: keyId, agent_id, status: "active" },
        remaining: {},
      };
      return reply({ rule_id: rule.rule.id, key_id: keyId, secret: `agk_mock_${keyId}` });
    },

    handKeyToAgent: () => reply({ ok: true }),

    listRules: () => reply(rule ? [withRemaining(rule)] : []),

    revokeKey() {
      revoke();
      return reply({ ok: true, held_payment_ids: payments.filter((p) => p.state === "held").map((p) => p.id) });
    },

    setTask(body) {
      const key = rule?.key;
      if (key?.status !== "active") return Promise.reject(new ApiError("NO_ACTIVE_KEY", "There's no active agent key to set a task for"));
      if (!(Date.parse(body.expires_at) > now().getTime())) return Promise.reject(new ApiError("INVALID_REQUEST", "expires_at must be in the future"));
      task = { ...body, key_id: key.id, set_at: nowIso() };
      audit("task.set", key.id, task.set_at, [], { ...body });
      return reply({ ok: true });
    },

    async chat(message, onEvent, signal) {
      if (rule?.key?.status !== "active") throw new ApiError("NO_KEY", "The customer app hasn't handed the agent a key yet");
      if (chatBusy) throw new ApiError("BUSY", "The agent is still working on the last message");
      chatBusy = true;
      try {
        await chatTurn(message, onEvent, signal);
      } finally {
        chatBusy = false;
      }
    },

    async resetChat() {
      if (chatBusy) throw new ApiError("BUSY", "The agent is still working on the last message");
      return reply({ ok: true });
    },

    listApprovals: () => reply(approvals),

    async answerApproval(approvalId, { approve }) {
      const appr = approvals.find((a) => a.id === approvalId);
      if (!appr) throw new Error(`MOCK: unknown approval ${approvalId}`);
      approvals = approvals.filter((a) => a.id !== approvalId);
      const p = find(appr.payment_id);
      if (!approve) {
        setState(p, "declined", ["CUSTOMER_DECLINED"]);
      } else if (rule?.key?.status !== "active") {
        setState(p, "declined", ["KEY_REVOKED"]); // hard checks re-run before reserving
      } else {
        // MOCK: the simulator holds at once. Real: the bank's checks and the TBC adapter. A receipt
        // for each state, as the bank writes them.
        setState(p, "reserved");
        setState(p, "submitting");
        setState(p, "held");
      }
      return reply({
        payment_id: p.id,
        status: p.state === "held" ? "approved" : "declined",
        reasons: p.reasons,
        approval_id: approvalId,
      });
    },

    listPayments: () => reply(payments),

    async cancelHold(paymentId) {
      const p = find(paymentId);
      if (p.state === "held") changeHold(p, "cancel");
      return reply({ state: p.state });
    },

    async fileDispute({ payment_id, text }) {
      // MOCK: a keyword stands in for A's dispute agent. An analyst still confirms in the console.
      const p = find(payment_id);
      if (p.state !== "held" && p.state !== "captured") throw new ApiError("NOT_DISPUTABLE", "Only a held or captured payment can be disputed");
      if (disputes.some((d) => d.payment_id === payment_id)) throw new ApiError("DISPUTE_EXISTS", "This payment already has a dispute");
      const notDelivered = /არ მო|never|not deliver/i.test(text);
      const decision: DisputeDecision = {
        id: id("disp"),
        payment_id,
        outcome: notDelivered ? "shop_refunds" : "human_review",
        status: "recommended",
        reasoning: notDelivered
          ? "მაღაზიისგან მიწოდების დადასტურება არ არის, ამიტომ რეკომენდაციაა, რომ მაღაზიამ თანხა დააბრუნოს."
          : "მტკიცებულება საკმარისი არ არის. საქმეს ანალიტიკოსი განიხილავს.",
        evidence: [...(p.cart ? [p.cart.id] : []), ...p.receipts.map((r) => r.payload.id)],
      };
      p.dispute = decision;
      disputes.unshift({ ...decision, text, created_at: nowIso() });
      audit("dispute.recommended", decision.id, nowIso(), [], { payment_id, outcome: decision.outcome });
      return reply(decision);
    },

    listDisputes: () => reply(disputes),

    async confirmDispute(disputeId, confirm) {
      const d = disputes.find((x) => x.id === disputeId);
      if (!d) throw new ApiError("NOT_FOUND", "Unknown dispute");
      if (d.status !== "recommended") throw new ApiError("DISPUTE_CLOSED", "This dispute was already answered");
      const p = find(d.payment_id);
      if (confirm && (d.outcome === "shop_refunds" || d.outcome === "operator_error")) {
        if (p.state === "held") changeHold(p, "cancel");
        else if (p.state === "captured") changeHold(p, "refund");
      }
      d.status = confirm ? "confirmed" : "rejected";
      const { text: _text, created_at: _at, ...decision } = d;
      p.dispute = decision;
      audit("dispute.confirmed", d.id, nowIso(), [], { payment_id: d.payment_id, outcome: d.outcome, status: d.status });
      return reply(decision);
    },

    // MOCK: no Solana call. Real: GET /api/receipts/:id/verify checks the devnet seal.
    verifyReceipt: () => reply({ ok: false, merkle_root: null, solana_tx: null, seal: "pending" as const }),

    watchEvents(onEvent, onConnection) {
      // Like the bank: the recent events first, then live ones.
      const timer = setTimeout(() => {
        onConnection?.(true);
        events.slice(-50).forEach((event) => onEvent(structuredClone(event)));
        watchers.add(onEvent);
      }, delay);
      return () => {
        clearTimeout(timer);
        watchers.delete(onEvent);
      };
    },

    async reconcile(paymentId, { outcome, tbc_pay_id }) {
      const p = find(paymentId);
      if (p.state !== "unknown") throw new ApiError("ILLEGAL_TRANSITION", `A payment can't move from ${p.state} to ${outcome}`);
      if (outcome === "held" && !tbc_pay_id) throw new ApiError("INVALID_REQUEST", "A hold needs TBC's payment id");
      // MOCK: the simulator's ids start with sim_, and anything else has no record. Real: the bank reads
      // TBC's record (rail.details) and refuses with 409 RECORD_MISMATCH when it disagrees.
      if (tbc_pay_id && !tbc_pay_id.startsWith("sim_")) throw new ApiError("RECORD_MISMATCH", "TBC has no payment with that id");
      if (tbc_pay_id) p.tbc_pay_id = tbc_pay_id;
      setState(p, outcome, outcome === "declined" ? ["PAYMENT_DECLINED"] : []);
      return reply({ state: p.state });
    },

    async unflagShop(shopId) {
      if (!["shop_a", "shop_b", "shop_c"].includes(shopId)) throw new ApiError("NOT_FOUND", "Unknown shop");
      flags.delete(shopId);
      audit("shop.unflagged", shopId, nowIso());
      return reply({ ok: true });
    },

    listShops: () => reply(["shop_a", "shop_b", "shop_c"].map((shop_id) => ({ shop_id, flagged: flags.get(shop_id) ?? null }))),

    // MOCK: the in-browser preview is always signed in as the demo customer. Real: the bank's session routes.
    session: () => reply(mockSession),
    signInDemo: () => reply(mockSession),
    signInWithPasskey: () => reply({ ...mockSession, method: "passkey" as const }),
    signOut: () => reply({ ok: true }),
    addPasskey: () => reply({ ok: true, credential_id: "mock_passkey" }),
    onSignInRequired: () => () => undefined,
  };
}

const mockSession = { signed_in: true as const, customer_id: "cus_demo", method: "demo" as const, fresh_until: "2099-01-01T00:00:00.000Z", passkeys: 0 };
