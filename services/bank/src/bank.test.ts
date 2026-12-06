import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { hashOf, sha256Hex, sign, verify, type Decision, type DeliveryEvent, type ReasonCode } from "@qedi/shared/node";
import { createBank, periodStart } from "./bank";
import { DAY, MIN, T0, baseRule, item, makeDeps, setup } from "./test-helpers";

type Setup = ReturnType<typeof setup>;
const food = () => [item("food", 500)];

test("two 70 GEL payments with 100 GEL left: exactly one reserves", async () => {
  const s = setup({ rule: { period: { kind: "month", budget_tetri: 10_000 } } });
  let release!: () => void;
  s.rail.gate = new Promise(r => { release = r; }); // the first payment is still in flight when the second is checked
  const first = s.pay(s.request(s.makeCart([item("food", 7_000)])));
  const second = s.pay(s.request(s.makeCart([item("food", 7_000)])));
  release();
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(d => d.status).sort(), ["approved", "declined"]);
  assert.deepEqual(results.find(d => d.status === "declined")!.reasons, ["OVER_PERIOD_BUDGET"]);
  assert.equal(s.rail.calls, 1);
});

test("periods follow Tbilisi time", () => {
  // Sunday 6 Dec 23:30 Tbilisi belongs to the week from Monday 30 Nov; Monday 7 Dec 00:10 starts a new one.
  assert.equal(periodStart(new Date("2026-12-06T19:30:00Z"), "week"), "2026-11-29T20:00:00.000Z");
  assert.equal(periodStart(new Date("2026-12-06T20:10:00Z"), "week"), "2026-12-06T20:00:00.000Z");
  assert.equal(periodStart(new Date("2026-11-30T21:00:00Z"), "month"), "2026-11-30T20:00:00.000Z"); // 1 Dec 01:00 Tbilisi
  assert.equal(periodStart(new Date("2026-11-30T19:00:00Z"), "month"), "2026-10-31T20:00:00.000Z"); // 30 Nov 23:00 Tbilisi
});

test("a payment counts in the week it was reserved in", async () => {
  const s = setup({ rule: { period: { kind: "week", budget_tetri: 10_000 } } });
  const payAt = (at: string, tetri: number) => { s.setNow(new Date(at)); return s.pay(s.request(s.makeCart([item("food", tetri)]))); };
  assert.equal((await payAt("2026-12-06T19:30:00Z", 8_000)).status, "approved");   // Sunday 23:30
  assert.deepEqual((await payAt("2026-12-06T19:45:00Z", 3_000)).reasons, ["OVER_PERIOD_BUDGET"]); // Sunday 23:45
  assert.equal((await payAt("2026-12-06T20:10:00Z", 8_000)).status, "approved");   // Monday 00:10
});

const reasonCases: [ReasonCode, Partial<Record<string, unknown>> | undefined, (s: Setup) => Promise<Decision>][] = [
  ["KEY_REVOKED", undefined, s => { const r = s.request(s.makeCart(food())); s.bank.revokeKey(s.key_id); return s.pay(r); }],
  ["KEY_EXPIRED", undefined, s => { s.setNow(new Date(T0.getTime() + 31 * DAY)); return s.pay(s.request(s.makeCart(food()))); }],
  ["BAD_AGENT_SIGNATURE", undefined, s => s.pay(s.request(s.makeCart(food()), {}, generateKeyPairSync("ed25519").privateKey))],
  ["STALE_REQUEST", undefined, s => s.pay(s.request(s.makeCart(food()), { ts: new Date(T0.getTime() - 6 * MIN).toISOString() }))],
  ["BAD_CART_SIGNATURE", undefined, s => s.pay(s.request(sign("qedi/cart/v1", s.makeCart(food()).payload, "shop_a", generateKeyPairSync("ed25519").privateKey)))],
  ["CART_EXPIRED", undefined, s => s.pay(s.request(s.makeCart(food(), { expires_at: new Date(T0.getTime() - 1).toISOString() })))],
  ["CART_ALREADY_USED", undefined, async s => { const cart = s.makeCart(food()); await s.pay(s.request(cart)); return s.pay(s.request(cart)); }],
  ["INVALID_CART", undefined, s => s.pay(s.request(s.makeCart([item("food", 500, 0)])))],
  ["AMOUNT_MISMATCH", undefined, s => s.pay(s.request(s.makeCart(food(), { total_tetri: 499 })))],
  ["DELIVERY_MISMATCH", undefined, s => s.pay(s.request(s.makeCart(food(), { delivery_ref: "addr_attacker" })))],
  ["SHOP_FLAGGED", undefined, s => { s.bank.flagShop("shop_a", "instruction in a listing"); return s.pay(s.request(s.makeCart(food()))); }],
  ["IDEMPOTENCY_CONFLICT", undefined, async s => {
    const first = s.request(s.makeCart(food()));
    await s.pay(first);
    return s.pay(s.request(s.makeCart(food()), { idempotency_key: first.payload.idempotency_key }));
  }],
  ["PAYMENT_DECLINED", undefined, s => { s.rail.next = "declined"; return s.pay(s.request(s.makeCart(food()))); }],
  ["SHOP_NOT_ALLOWED", undefined, s => s.pay(s.request(s.makeCart(food(), { shop_id: "shop_c" })))],
  ["CATEGORY_NOT_ALLOWED", undefined, s => s.pay(s.request(s.makeCart([item("electronics", 500)])))],
  ["OVER_PER_ORDER", { per_order_max_tetri: 1_000 }, s => s.pay(s.request(s.makeCart([item("food", 1_500)])))],
  ["OVER_PERIOD_BUDGET", { period: { kind: "month", budget_tetri: 1_000 } }, s => s.pay(s.request(s.makeCart([item("food", 1_500)])))],
  ["OVER_CATEGORY_BUDGET", { category_budgets_tetri: { food: 1_000 } }, s => s.pay(s.request(s.makeCart([item("food", 1_500)])))],
  ["OVER_TOTAL_BUDGET", { period: undefined, total_budget_tetri: 1_000 }, s => s.pay(s.request(s.makeCart([item("food", 1_500)])))],
];
for (const [code, rule, run] of reasonCases) {
  test(`declines with ${code}`, async () => {
    const decision = await run(setup({ rule }));
    assert.equal(decision.status, "declined");
    assert.ok(decision.reasons.includes(code), `got ${decision.reasons.join(", ")}`);
  });
}

test("declines with INTERNAL when a check crashes, without storing the idempotency key", async () => {
  const s = setup({ shopPublicKey: () => { throw new Error("key store down"); } });
  const decision = await s.pay(s.request(s.makeCart(food())));
  assert.deepEqual([decision.status, decision.reasons], ["declined", ["INTERNAL"]]);
  assert.equal(s.rail.calls, 0);
});

test("same request twice returns the first decision and charges once; same key, different request conflicts", async () => {
  const s = setup();
  const request = s.request(s.makeCart(food()));
  const first = await s.pay(request);
  assert.equal(first.status, "approved");
  assert.deepEqual(await s.pay(request), first);
  const conflict = await s.pay(s.request(s.makeCart([item("food", 600)]), { idempotency_key: request.payload.idempotency_key }));
  assert.notEqual(conflict.payment_id, first.payment_id);
  assert.deepEqual(conflict.reasons, ["IDEMPOTENCY_CONFLICT"]);
  assert.equal(s.rail.calls, 1);
});

test("a lost rail response leaves the payment unknown, keeps the reservation and is never resent", async () => {
  const s = setup({ rule: { period: { kind: "month", budget_tetri: 10_000 } } });
  s.rail.next = "throw";
  const request = s.request(s.makeCart([item("food", 7_000)]));
  const decision = await s.pay(request);
  assert.equal(decision.status, "unknown");
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 3_000);
  s.rail.next = "held";
  assert.deepEqual(await s.pay(request), decision);
  assert.equal(s.rail.calls, 1);
});

test("a rail timeout also means unknown", async () => {
  const s = setup({ railTimeoutMs: 20 });
  s.rail.gate = new Promise(() => {});
  assert.equal((await s.pay(s.request(s.makeCart(food())))).status, "unknown");
});

test("an illegal transition throws, changes nothing and leaves an audit event", async () => {
  const s = setup();
  const { payment } = s.bank.reserve(s.key_id, s.request(s.makeCart(food())));
  s.bank.revokeKey(s.key_id); // reserved → released
  assert.throws(() => s.bank.reconcile(payment.id, { outcome: "held" }), { code: "ILLEGAL_TRANSITION" });
  assert.equal(s.bank.paymentStatus(s.key_id, payment.id).state, "released");
  assert.ok(s.bank.recentEvents().some(e => e.subject_id === payment.id && e.data?.error === "ILLEGAL_TRANSITION"));
});

test("a cart expiring after reservation releases the budget before dispatch", async () => {
  const s = setup();
  const cart = s.makeCart(food());
  const { payment } = s.bank.reserve(s.key_id, s.request(cart));
  s.setNow(new Date(cart.payload.expires_at));
  assert.equal((await s.bank.submit(payment.id)).state, "released");
  assert.deepEqual(s.bank.paymentStatus(s.key_id, payment.id).reasons, ["CART_EXPIRED"]);
  assert.equal(s.rail.calls, 0);
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 30_000);
});

test("revoking between reservation and sending releases the budget and sends nothing", async () => {
  const s = setup();
  const { payment } = s.bank.reserve(s.key_id, s.request(s.makeCart(food())));
  assert.equal(payment.state, "reserved");
  assert.deepEqual(s.bank.revokeKey(s.key_id), { ok: true, held_payment_ids: [] });
  assert.equal((await s.bank.submit(payment.id)).state, "released");

  // The submitting transaction re-checks the key on its own, too.
  const t = setup();
  const reserved = t.bank.reserve(t.key_id, t.request(t.makeCart(food()))).payment;
  t.deps.db.prepare("UPDATE keys SET status = 'revoked'").run();
  const sent = await t.bank.submit(reserved.id);
  assert.deepEqual([sent.state, JSON.parse(sent.reasons)], ["released", ["KEY_REVOKED"]]);
  assert.equal(s.rail.calls + t.rail.calls, 0);
});

test("revoking lists held payments so the customer can cancel them", async () => {
  const s = setup();
  const held = await s.pay(s.request(s.makeCart(food())));
  assert.deepEqual(s.bank.revokeKey(s.key_id).held_payment_ids, [held.payment_id]);
});

test("startup turns submitting into unknown", async () => {
  const s = setup({ railTimeoutMs: 50 });
  s.rail.gate = new Promise(() => {}); // the bank "crashes" while waiting for the rail
  const inFlight = s.pay(s.request(s.makeCart(food())));
  const [p] = s.bank.listPayments();
  assert.equal(p.state, "submitting");
  const restarted = createBank(s.deps);
  assert.equal(restarted.paymentStatus(s.key_id, p.id).state, "unknown");
  assert.equal((await inFlight).status, "unknown");
  assert.equal(s.rail.calls, 1);
});

test("every state change gets a bank-signed receipt with the next seq", async () => {
  const s = setup();
  await s.pay(s.request(s.makeCart(food())));
  const [p] = s.bank.listPayments();
  assert.deepEqual(p.receipts.map(r => r.payload.state), ["reserved", "submitting", "held"]);
  const first = p.receipts[0].payload.seq;
  assert.deepEqual(p.receipts.map(r => r.payload.seq), [first, first + 1, first + 2]);
  for (const r of p.receipts) assert.ok(verify(r, "qedi/receipt/v1", s.keys.bank.publicKey));
  assert.equal(p.receipts[2].payload.tbc_pay_id, "tbc_1");
  assert.deepEqual(s.shops.orders, [p.id]);
});

test("an analyst reconciles an unknown payment, and only an unknown one", async () => {
  const s = setup({ rule: { period: { kind: "month", budget_tetri: 10_000 } } });
  s.rail.next = "throw";
  const lost = await s.pay(s.request(s.makeCart([item("food", 7_000)])));
  assert.deepEqual(s.bank.reconcile(lost.payment_id, { outcome: "declined" }), { state: "declined" });
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 10_000); // a definite failure frees the budget
  assert.throws(() => s.bank.reconcile(lost.payment_id, { outcome: "held" }), { code: "ILLEGAL_TRANSITION" });

  const other = await s.pay(s.request(s.makeCart([item("food", 7_000)])));
  assert.deepEqual(s.bank.reconcile(other.payment_id, { outcome: "held", tbc_pay_id: "tbc_found" }), { state: "held" });
});

test("rules: budget required, one active key, secret stored only as a hash", () => {
  const k = makeDeps();
  const bank = createBank(k.deps);
  const body = (rule: object) => ({ rule, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  assert.throws(() => bank.createRule(body({ ...baseRule, period: undefined })), { code: "INVALID_RULE" });
  const { key_id, secret } = bank.createRule(body(baseRule));
  assert.throws(() => bank.createRule(body(baseRule)), { code: "KEY_EXISTS" });
  const row = k.deps.db.prepare("SELECT secret_hash FROM keys WHERE id = ?").get(key_id) as { secret_hash: string };
  assert.equal(row.secret_hash, sha256Hex(secret));
  assert.equal(bank.keyForSecret(secret)?.id, key_id);
  assert.match(bank.listRules()[0].summary, /თვეში 300\.00₾/);
  assert.equal(JSON.stringify(bank.listRules()).includes("rec_test_0000123456"), false); // full rec_id never shown
});

test("only the caller that moves a reservation to submitting dispatches the hold", async () => {
  const s = setup();
  const { payment } = s.bank.reserve(s.key_id, s.request(s.makeCart([item("food", 9600)])));
  let finish!: () => void;
  s.rail.gate = new Promise<void>(resolve => { finish = resolve; });
  const first = s.bank.submit(payment.id);
  const duplicate = s.bank.submit(payment.id);
  finish();
  const [completed] = await Promise.all([first, duplicate]);
  assert.equal(completed.state, "held");
  assert.equal(s.rail.calls, 1);
});

test("same-price replacements and changed fees need a new cart approval", async () => {
  const s = setup({ rule: ASK });
  const original = s.request(s.makeCart([item("food", 10400)]));
  const decision = await s.pay(original);
  await s.bank.answerApproval(decision.approval_id!, { approve: true });
  const approvedCartHash = hashOf(original.payload.cart.payload);
  const [receipt] = s.bank.listPayments().find(p => p.id === decision.payment_id)!.receipts.slice(-1);
  assert.equal(receipt.payload.cart_hash, approvedCartHash);
  assert.equal(receipt.payload.approval_id, decision.approval_id);
  for (const replacement of [
    s.makeCart([{ ...item("food", 10400), product_id: "replacement" }]),
    s.makeCart([item("food", 9600)], { fees_tetri: 800, total_tetri: 10400 }),
  ]) {
    const next = await s.pay(s.request(replacement));
    assert.equal(next.status, "pending_approval");
    assert.notEqual(next.approval_id, decision.approval_id);
    const [pending] = s.bank.listApprovals();
    assert.equal(pending.grant.cart_hash, hashOf(replacement.payload));
    assert.notEqual(pending.grant.cart_hash, approvedCartHash);
    await s.bank.answerApproval(next.approval_id!, { approve: false });
  }
  await s.pay(original);
  assert.equal(s.rail.calls, 1);
});

test("an analyst's reconcile has to agree with TBC's own record", async () => {
  const s = setup({ rule: { period: { kind: "month", budget_tetri: 20_000 } } });
  s.rail.next = "throw";
  const lost = (await s.pay(s.request(s.makeCart([item("food", 7_000)])))).payment_id;
  const record = (over: object = {}) => ({
    tbc_pay_id: "tbc_x", payment_id: undefined, status: "held" as const, currency: "GEL", amount_tetri: 7_000,
    captured_tetri: 0, returned_tetri: 0, pre_auth: true, card_masked: undefined, ...over,
  });
  const refused = (body: object, code: string) => assert.rejects(s.bank.reconcileChecked(lost, body), { code });

  await refused({ outcome: "held" }, "INVALID_REQUEST");                          // a hold needs TBC's id
  await refused({ outcome: "declined" }, "INVALID_REQUEST");                      // and so does a decline: TBC may hold the money
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");     // TBC has no such payment
  s.rail.records.set("tbc_x", record({ amount_tetri: 6_000 }));
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");     // another amount
  s.rail.records.set("tbc_x", record({ status: "failed" }));
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");     // TBC says it failed
  s.rail.records.set("tbc_x", record({ payment_id: "pay_someone_else" }));
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");     // TBC names another payment
  const details = s.rail.details;
  s.rail.details = async () => { throw new Error("TBC unreachable"); };
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RAIL_UNAVAILABLE");
  s.rail.details = details;
  assert.equal(s.bank.paymentStatus(s.key_id, lost).state, "unknown");          // nothing changed so far
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 13_000);         // and the budget stays reserved

  s.rail.records.set("tbc_x", record());
  await refused({ outcome: "held", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");
  s.rail.records.set("tbc_x", record({ status: "failed" }));
  await refused({ outcome: "declined", tbc_pay_id: "tbc_x" }, "RECORD_MISMATCH");
  assert.equal(s.bank.paymentStatus(s.key_id, lost).state, "unknown");
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 13_000);
  s.rail.records.set("tbc_x", record({ payment_id: lost }));
  assert.deepEqual(await s.bank.reconcileChecked(lost, { outcome: "held", tbc_pay_id: "tbc_x" }), { state: "held" });
  assert.deepEqual(s.shops.orders, [lost]);                                       // the shop gets the order after the hold

  const another = (await s.pay(s.request(s.makeCart([item("food", 7_000)])))).payment_id;
  await assert.rejects(s.bank.reconcileChecked(another, { outcome: "held", tbc_pay_id: "tbc_x" }), { code: "RECORD_MISMATCH" });
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 6_000);
  s.rail.records.set("tbc_y", record({ tbc_pay_id: "tbc_y", payment_id: another, status: "failed" }));
  assert.deepEqual(await s.bank.reconcileChecked(another, { outcome: "declined", tbc_pay_id: "tbc_y" }), { state: "declined" });
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 13_000);         // TBC's failure frees the budget
});

test("rules always pay with the saved card; a draft shows it masked and keeps its hash", async () => {
  const savedCard = { rec_id: "rec_saved_0000009999", masked: "•••• 9999" };
  const ruleModel = async () => ({
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "t", name: "propose_rule", input: { categories: ["food"], period: { kind: "month", budget_tetri: 30_000 }, over_limit: "ask" } }],
  });
  const k = makeDeps({ savedCard, ruleModel });
  const bank = createBank(k.deps);

  const draft = await bank.draft({ text: "სურსათზე თვეში 300 ლარი" });
  assert.ok("rule" in draft);
  assert.deepEqual(draft.rule.funding, { kind: "tbc_saved_card", rec_id: "…9999", masked: "•••• 9999" });
  assert.equal(JSON.stringify(draft).includes(savedCard.rec_id), false);

  // The browser sends the masked rule back; the bank puts the card back and stores the hash the customer saw.
  const { rule_id } = bank.createRule({ rule: draft.rule, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  const stored = k.deps.db.prepare("SELECT json, rule_hash FROM rules WHERE id = ?").get(rule_id) as { json: string; rule_hash: string };
  assert.equal(stored.rule_hash, draft.rule_hash);
  assert.deepEqual(JSON.parse(stored.json).funding, { kind: "tbc_saved_card", ...savedCard });

  // A card named in the request is never used.
  const o = makeDeps({ savedCard });
  const id = createBank(o.deps).createRule({ rule: baseRule, agent_id: "agent_demo", agent_public_key: o.agentPublicKey }).rule_id;
  const json = (o.deps.db.prepare("SELECT json FROM rules WHERE id = ?").get(id) as { json: string }).json;
  assert.deepEqual(JSON.parse(json).funding, { kind: "tbc_saved_card", ...savedCard });
});

test("with no saved card, a draft and a rule on the masked card are refused", async () => {
  const k = makeDeps({ ruleModel: async () => { throw new Error("the model isn't called"); } });
  const bank = createBank(k.deps);
  await assert.rejects(bank.draft({ text: "სურსათზე თვეში 300 ლარი" }), { code: "NO_SAVED_CARD" });
  const masked = { ...baseRule, funding: { kind: "tbc_saved_card" as const, rec_id: "…1234", masked: "•••• 1234" } };
  assert.throws(() => bank.createRule({ rule: masked, agent_id: "agent_demo", agent_public_key: k.agentPublicKey }), { code: "NO_SAVED_CARD" });
  assert.equal((k.deps.db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number }).n, 0);
});

test("the shop list shows each shop's flag until an analyst clears it", () => {
  const s = setup();
  assert.deepEqual(s.bank.listShops(), [{ shop_id: "shop_a", flagged: null }, { shop_id: "shop_b", flagged: null }, { shop_id: "shop_c", flagged: null }]);
  s.bank.flagShop("shop_c", "instruction in a listing");
  assert.deepEqual(s.bank.listShops()[2], { shop_id: "shop_c", flagged: { at: T0.toISOString(), reason: "instruction in a listing" } });
  s.bank.unflagShop("shop_c");
  assert.equal(s.bank.listShops()[2].flagged, null);
});

const ASK = { over_limit: "ask", per_order_max_tetri: 10_000 } as const;
const overLimit = (s: Setup) => s.pay(s.request(s.makeCart([item("food", 10_400)])));

test("over the limit with ask: the customer approves this exact cart, once, and every check runs again", async () => {
  const s = setup({ rule: ASK });
  const request = s.request(s.makeCart([item("food", 10_400)]));
  const asked = await s.pay(request);
  assert.deepEqual([asked.status, asked.reasons], ["pending_approval", ["OVER_PER_ORDER"]]);
  assert.match(asked.approval_id!, /^appr_/);
  assert.equal(s.rail.calls, 0);
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 30_000);   // nothing reserved while the customer decides
  assert.deepEqual(await s.pay(request), asked);                            // the same request, the same answer

  const [a] = s.bank.listApprovals();
  const cart = request.payload.cart;
  assert.deepEqual([a.id, a.payment_id, a.reasons, a.cart], [asked.approval_id, asked.payment_id, ["OVER_PER_ORDER"], cart]);
  assert.deepEqual(a.grant, {
    cart_hash: hashOf(cart.payload), rule_hash: s.bank.listRules()[0].rule_hash, key_id: s.key_id,
    amount_tetri: 10_400, expires_at: cart.payload.expires_at,
  });

  // One approval waits at a time, and the waiting cart can't be paid through another request.
  assert.deepEqual((await s.pay(s.request(s.makeCart([item("food", 12_000)])))).reasons, ["OVER_PER_ORDER", "APPROVAL_PENDING"]);
  assert.deepEqual((await s.pay(s.request(cart))).reasons, ["CART_ALREADY_USED", "OVER_PER_ORDER"]);

  const approved = await s.bank.answerApproval(a.id, { approve: true });
  assert.deepEqual([approved.status, approved.reasons, approved.approval_id], ["approved", [], a.id]);
  const p = s.bank.listPayments().find(x => x.id === asked.payment_id)!;
  assert.equal(p.approval_id, a.id);
  assert.deepEqual(p.receipts.map(r => [r.payload.state, r.payload.approval_id]),
    [["pending_approval", undefined], ["reserved", a.id], ["submitting", a.id], ["held", a.id]]);
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 30_000 - 10_400);
  assert.deepEqual(s.bank.recentEvents().filter(e => e.subject_id === a.id).map(e => e.kind), ["approval.requested", "approval.answered"]);

  // Replayed: refused, nothing sent again. A changed cart is a new payment and needs its own approval.
  await assert.rejects(s.bank.answerApproval(a.id, { approve: true }), { code: "ALREADY_ANSWERED" });
  assert.equal(s.rail.calls, 1);
  const changed = await s.pay(s.request(s.makeCart([item("food", 10_500)])));
  assert.equal(changed.status, "pending_approval");
  assert.notEqual(changed.approval_id, a.id);
});

test("a no, a lapsed cart, a revoked key or budget spent meanwhile ends an approval without a charge; hard reasons never ask", async () => {
  const refused = setup({ rule: ASK });
  const a1 = await overLimit(refused);
  assert.deepEqual(await refused.bank.answerApproval(a1.approval_id!, { approve: false }),
    { payment_id: a1.payment_id, status: "declined", reasons: ["CUSTOMER_DECLINED"], approval_id: a1.approval_id });

  const lapsed = setup({ rule: ASK });
  const a2 = await overLimit(lapsed);
  lapsed.setNow(new Date(T0.getTime() + 11 * MIN));                       // carts live 10 minutes
  assert.deepEqual(lapsed.bank.listApprovals(), []);
  assert.deepEqual(lapsed.bank.paymentStatus(lapsed.key_id, a2.payment_id).reasons, ["CART_EXPIRED"]);
  await assert.rejects(lapsed.bank.answerApproval(a2.approval_id!, { approve: true }), { code: "ALREADY_ANSWERED" });

  const revoked = setup({ rule: ASK });
  const a3 = await overLimit(revoked);
  revoked.bank.revokeKey(revoked.key_id);
  assert.deepEqual(revoked.bank.paymentStatus(revoked.key_id, a3.payment_id), { payment_id: a3.payment_id, state: "declined", reasons: ["KEY_REVOKED"] });

  // The yes covers what the customer was shown. Budget spent since then is a new reason, and it declines.
  const spent = setup({ rule: { ...ASK, period: { kind: "month", budget_tetri: 15_000 } } });
  const a4 = await overLimit(spent);
  assert.equal((await spent.pay(spent.request(spent.makeCart([item("food", 6_000)])))).status, "approved");
  const late = await spent.bank.answerApproval(a4.approval_id!, { approve: true });
  assert.deepEqual([late.status, late.reasons], ["declined", ["OVER_PERIOD_BUDGET"]]);

  const hard = setup({ rule: ASK });
  const wrongAddress = await hard.pay(hard.request(hard.makeCart([item("food", 10_400)], { delivery_ref: "addr_elsewhere" })));
  assert.deepEqual([wrongAddress.status, wrongAddress.reasons, hard.bank.listApprovals()], ["declined", ["DELIVERY_MISMATCH", "OVER_PER_ORDER"], []]);

  for (const s of [refused, lapsed, revoked, hard]) assert.equal(s.rail.calls, 0);
  assert.equal(spent.rail.calls, 1);                                         // only the 60 ₾ payment
});

const deliveryOf = (s: Setup, payment_id: string, kind: DeliveryEvent["kind"], shop_id = "shop_a", key = s.keys.shop.privateKey) =>
  sign("qedi/delivery/v1", { payment_id, shop_id, kind, at: T0.toISOString() }, shop_id, key);
const stateOf = (s: Setup, id: string) => s.bank.paymentStatus(s.key_id, id).state;
const left = (s: Setup) => s.bank.limits(s.key_id).remaining.period_tetri;

test("the shop's signed delivery captures the hold, once; a failed delivery only records the event", async () => {
  const s = setup();
  const { payment_id } = await s.pay(s.request(s.makeCart(food())));
  await assert.rejects(s.bank.shopEvent(deliveryOf(s, payment_id, "delivered", "shop_a", generateKeyPairSync("ed25519").privateKey)), { code: "BAD_SIGNATURE" });
  await assert.rejects(s.bank.shopEvent(deliveryOf(s, payment_id, "delivered", "shop_b")), { code: "NOT_FOUND" }); // not shop B's payment
  assert.deepEqual(await s.bank.shopEvent(deliveryOf(s, payment_id, "failed")), { ok: true, state: "held" });
  assert.deepEqual(s.rail.changes, []);

  s.rail.change = "throw"; // TBC captures, but its answer is lost: TBC's record decides
  assert.deepEqual(await s.bank.shopEvent(deliveryOf(s, payment_id, "delivered")), { ok: true, state: "captured" });
  assert.deepEqual(await s.bank.shopEvent(deliveryOf(s, payment_id, "delivered")), { ok: true, state: "captured" });
  assert.deepEqual(s.rail.changes, [`capture:${payment_id}`]); // the repeat sent nothing
  const [p] = s.bank.listPayments();
  assert.deepEqual(p.receipts.map(r => r.payload.state), ["reserved", "submitting", "held", "captured"]);
  assert.deepEqual(p.deliveries.map(d => d.payload.kind), ["failed", "delivered"]);
  assert.equal(left(s), 30_000 - 500); // a capture stays counted

  // Cancel after capture is an illegal transition: refused, audited, nothing sent.
  await assert.rejects(s.bank.cancelHold(payment_id), { code: "ILLEGAL_TRANSITION" });
  assert.ok(s.bank.recentEvents().some(e => e.subject_id === payment_id && e.data?.error === "ILLEGAL_TRANSITION"));
  assert.equal(s.rail.changes.length, 1);
});

test("cancel releases a hold and restores the budget once; a refused or unconfirmed cancel keeps it", async () => {
  const s = setup();
  const [a, b, c] = [
    await s.pay(s.request(s.makeCart(food()))), await s.pay(s.request(s.makeCart(food()))), await s.pay(s.request(s.makeCart(food()))),
  ].map(d => d.payment_id);
  assert.equal(left(s), 30_000 - 1_500);

  s.rail.change = "declined";
  await assert.rejects(s.bank.cancelHold(a), { code: "RAIL_DECLINED" });
  assert.deepEqual([stateOf(s, a), left(s)], ["held", 28_500]);

  s.rail.change = "throw"; // released at TBC, answer lost: the record shows it
  assert.equal((await s.bank.cancelHold(a)).state, "released");
  assert.equal(left(s), 29_000);
  await assert.rejects(s.bank.cancelHold(a), { code: "ILLEGAL_TRANSITION" }); // once

  const details = s.rail.details;
  s.rail.details = async () => { throw new Error("TBC unreachable"); };
  await assert.rejects(s.bank.cancelHold(b), { code: "RAIL_UNCERTAIN" });
  assert.deepEqual([stateOf(s, b), left(s)], ["held", 29_000]); // unconfirmed: the budget stays reserved
  s.rail.details = details;
  s.rail.change = "done";
  assert.equal((await s.bank.cancelHold(b)).state, "released"); // asking again is safe

  let open!: () => void;
  s.rail.gate = new Promise(r => { open = r; });
  const first = s.bank.cancelHold(c);
  await assert.rejects(s.bank.cancelHold(c), { code: "IN_PROGRESS" }); // two at once: one goes to TBC
  open();
  assert.equal((await first).state, "released");
  assert.equal(left(s), 30_000);
  assert.equal(s.rail.changes.filter(x => x === `cancel:${c}`).length, 1);
});

test("a task cap narrows the rule: across payments, to its categories, until it ends", async () => {
  const s = setup();
  const pay = async (category: "food" | "pharmacy", tetri: number) => s.pay(s.request(s.makeCart([item(category, tetri)])));
  assert.equal((await pay("food", 5_000)).status, "approved");                    // before the task: doesn't count
  const ends = new Date(T0.getTime() + DAY).toISOString();
  assert.deepEqual(s.bank.setTask({ max_tetri: 6_000, categories: ["food"], expires_at: ends }), { ok: true });
  assert.deepEqual(s.bank.limits(s.key_id).task, { max_tetri: 6_000, remaining_tetri: 6_000, categories: ["food"], expires_at: ends });
  assert.deepEqual(s.bank.recentEvents().filter(e => e.kind === "task.set").map(e => [e.subject_id, e.data]),
    [[s.key_id, { max_tetri: 6_000, categories: ["food"], expires_at: ends }]]);

  assert.equal((await pay("food", 4_000)).status, "approved");
  assert.deepEqual((await pay("food", 2_500)).reasons, ["OVER_TASK_BUDGET"]);     // 40 + 25 > 60, though the rule has 210 left
  assert.deepEqual((await pay("pharmacy", 500)).reasons, ["CATEGORY_NOT_ALLOWED"]); // the rule allows pharmacy, the task doesn't
  assert.equal(s.bank.limits(s.key_id).task!.remaining_tetri, 2_000);              // declines count nothing
  assert.deepEqual(s.bank.listRules()[0].task, s.bank.limits(s.key_id).task);      // the customer app sees what the agent sees

  s.bank.setTask({ max_tetri: 1_000, expires_at: ends });                         // a new task counts from zero
  assert.deepEqual(s.bank.limits(s.key_id).task, { max_tetri: 1_000, remaining_tetri: 1_000, expires_at: ends });
  assert.equal((await pay("pharmacy", 500)).status, "approved");

  s.setNow(new Date(T0.getTime() + DAY + MIN));                                   // the task ends: the rule alone applies
  assert.equal(s.bank.limits(s.key_id).task, undefined);
  assert.equal(s.bank.listRules()[0].task, undefined);
  assert.equal((await pay("food", 2_500)).status, "approved");
});

test("over the task cap with ask, the customer approves; without an active key or with a past end, no task", async () => {
  const s = setup({ rule: ASK });
  s.bank.setTask({ max_tetri: 6_000, expires_at: new Date(T0.getTime() + DAY).toISOString() });
  const asked = await s.pay(s.request(s.makeCart([item("food", 7_000)])));
  assert.deepEqual([asked.status, asked.reasons], ["pending_approval", ["OVER_TASK_BUDGET"]]);
  assert.equal((await s.bank.answerApproval(asked.approval_id!, { approve: true })).status, "approved");
  assert.equal(s.bank.limits(s.key_id).task!.remaining_tetri, 0);

  assert.throws(() => s.bank.setTask({ max_tetri: 6_000, expires_at: T0.toISOString() }), { code: "INVALID_REQUEST" });
  assert.throws(() => s.bank.setTask({ max_tetri: 0, expires_at: new Date(T0.getTime() + DAY).toISOString() }), { code: "INVALID_REQUEST" });
  s.bank.revokeKey(s.key_id);
  assert.equal(s.bank.listRules()[0].task, undefined);                             // a revoked key has no task
  assert.throws(() => s.bank.setTask({ max_tetri: 6_000, expires_at: new Date(T0.getTime() + DAY).toISOString() }), { code: "NO_ACTIVE_KEY" });
});
