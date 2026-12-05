import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { sha256Hex, sign, verify, type Decision, type ReasonCode } from "@qedi/shared/node";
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

  s.rail.records.set("tbc_x", record());                                          // no echo of our id: the analyst links it
  assert.deepEqual(await s.bank.reconcileChecked(lost, { outcome: "held", tbc_pay_id: "tbc_x" }), { state: "held" });
  assert.deepEqual(s.shops.orders, [lost]);                                       // the shop gets the order after the hold

  const another = (await s.pay(s.request(s.makeCart([item("food", 7_000)])))).payment_id;
  await assert.rejects(s.bank.reconcileChecked(another, { outcome: "held", tbc_pay_id: "tbc_x" }), { code: "TBC_PAYMENT_TAKEN" });
  assert.deepEqual(await s.bank.reconcileChecked(another, { outcome: "declined" }), { state: "declined" });
  assert.equal(s.bank.limits(s.key_id).remaining.period_tetri, 13_000);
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
