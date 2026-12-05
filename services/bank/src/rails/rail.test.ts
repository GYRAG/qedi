// The bank's Rail port on the TBC adapter, tested through the real bank (createBank: checks,
// reservation, state machine, signed receipts, audit log) and the simulator over HTTP.
// Only the shop-signed cart and the throwaway keys come from the bank's own test helpers.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { verify } from "@qedi/shared/node";
import { createBank } from "../bank";
import { baseRule, item, makeDeps } from "../test-helpers";
import { tbcCallback } from "./callback";
import { ProviderDeclined, ProviderUncertain } from "./provider";
import type { Provider, ProviderPayment } from "./provider";
import { TbcRail } from "./rail";
import type { RailRecord } from "./rail";
import { TbcClient } from "./tbc-client";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./tbc-simulator";
import type { MockTbcOptions } from "./tbc-simulator";

const card = { kind: "tbc_saved_card", rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } as const;

async function world(t: TestContext, options: { rule?: object; timeoutMs?: number; sim?: MockTbcOptions } = {}) {
  const mock = await startMockTbc(options.sim);
  const k = makeDeps();
  // The plain TBC adapter, as the bank would run it: no simulator-only lookup by our payment id.
  const rail = new TbcRail(new TbcClient({
    mode: "mock", baseUrl: mock.url, ...MOCK_CREDENTIALS, ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  }));
  const bank = createBank({ ...k.deps, rail });
  const { key_id } = bank.createRule({ rule: { ...baseRule, funding: card, ...options.rule }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  t.after(async () => { k.deps.db.close(); await mock.close(); });
  const food = (tetri: number) => k.request(k.makeCart([item("food", tetri)]));
  return {
    ...k, bank, rail, key_id, sim: mock.sim, food,
    pay: (tetri: number) => bank.requestPayment(key_id, food(tetri)),
    payment: (id: string) => bank.listPayments().find(p => p.id === id)!,
    left: () => bank.limits(key_id).remaining.period_tetri,    // baseRule: 30,000 tetri a month
  };
}

test("over the limit nothing reaches the provider; within it, one hold for the exact amount, with a signed receipt", async t => {
  const w = await world(t, { rule: { per_order_max_tetri: 10_000 } });

  // 9,600 goods + 800 delivery = 10,400 > 10,000.
  const withDelivery = w.makeCart([item("food", 9_600)], { fees_tetri: 800, total_tetri: 10_400 });
  const refused = await w.bank.requestPayment(w.key_id, w.request(withDelivery));
  assert.deepEqual([refused.status, refused.reasons], ["declined", ["OVER_PER_ORDER"]]);
  assert.equal(w.sim.requests.length, 0);             // not one request, not even for a token

  const request = w.food(9_600);
  const approved = await w.bank.requestPayment(w.key_id, request);
  assert.deepEqual([approved.status, approved.reasons], ["approved", []]);
  const atProvider = w.sim.findByMerchantPaymentId(approved.payment_id)!;
  assert.deepEqual([atProvider.status, atProvider.amount, atProvider.preAuth], ["WaitingConfirm", 96, true]);

  const payment = w.payment(approved.payment_id);
  assert.deepEqual([payment.state, payment.amount_tetri, payment.tbc_pay_id, payment.rail], ["held", 9_600, atProvider.payId, "simulator"]);
  assert.deepEqual(payment.receipts.map(r => r.payload.state), ["reserved", "submitting", "held"]);
  assert.equal(payment.receipts[2].payload.tbc_pay_id, atProvider.payId);
  for (const receipt of payment.receipts) assert.ok(verify(receipt, "qedi/receipt/v1", w.keys.bank.publicKey));
  assert.ok(w.bank.recentEvents().some(e => e.subject_id === payment.id && e.data?.to === "held" && e.data?.rail === "simulator"));
  // The saved-card reference went to the provider and nowhere else.
  assert.ok(!JSON.stringify([w.bank.listPayments(), w.bank.recentEvents(), w.sim.requests]).includes(MOCK_SAVED_CARD.recId));

  // The same request again is the same decision. The same cart under a new request id is refused.
  assert.deepEqual(await w.bank.requestPayment(w.key_id, request), approved);
  assert.deepEqual((await w.bank.requestPayment(w.key_id, w.request(request.payload.cart))).reasons, ["CART_ALREADY_USED"]);
  assert.deepEqual([w.sim.stats.execution, w.sim.stats.completion, w.sim.stats.cancel], [1, 0, 0]);
  assert.equal(w.left(), 30_000 - 9_600);
});

test("a provider refusal declines and frees the budget; a lost response, a timeout, a server error or an undocumented refusal code is unknown and keeps it", async t => {
  const w = await world(t, { timeoutMs: 150 });

  for (const outcome of ["decline_400", "decline"] as const) {      // 400 + resultCode, and a record with status Failed
    w.sim.next(outcome);
    const decision = await w.pay(9_600);
    assert.deepEqual([decision.status, decision.reasons, w.left()], ["declined", ["PAYMENT_DECLINED"], 30_000], outcome);
  }

  let left = 30_000;
  for (const outcome of ["drop", "timeout", "error_500", "drop_request", "unlisted_400"] as const) {
    w.sim.next(outcome);
    const request = w.food(1_000);
    const decision = await w.bank.requestPayment(w.key_id, request);
    left -= 1_000;
    assert.deepEqual([decision.status, decision.reasons, w.left()], ["unknown", [], left], outcome);
    assert.equal(w.payment(decision.payment_id).state, "unknown");
    // Asked again, the bank gives the same answer and sends nothing.
    const sent = w.sim.requests.length;
    assert.deepEqual(await w.bank.requestPayment(w.key_id, request), decision);
    assert.equal(w.sim.requests.length, sent, outcome);
  }
});

test("two orders at once that together exceed the budget: one reservation, one provider submission", async t => {
  const w = await world(t, { rule: { period: { kind: "month", budget_tetri: 10_000 } } });
  const decisions = await Promise.all([w.pay(7_000), w.pay(7_000)]);
  assert.deepEqual(decisions.map(d => d.status).sort(), ["approved", "declined"]);
  assert.deepEqual(decisions.find(d => d.status === "declined")!.reasons, ["OVER_PERIOD_BUDGET"]);
  assert.equal(w.sim.stats.execution, 1);
  assert.equal(w.left(), 3_000);
});

test("a key revoked between the reservation and sending: nothing reaches the provider", async t => {
  const w = await world(t);
  const { payment } = w.bank.reserve(w.key_id, w.food(9_600));
  assert.equal(payment.state, "reserved");
  w.bank.revokeKey(w.key_id);
  assert.equal((await w.bank.submit(payment.id)).state, "released");
  assert.equal(w.sim.requests.length, 0);
});

test("executeHold says held only for the exact hold, declined only for a definite refusal, and throws otherwise", async () => {
  const record = (change: Partial<ProviderPayment> = {}): ProviderPayment => ({
    providerPaymentId: "sim1", status: "held", currency: "GEL", amountTetri: 9_600, confirmedTetri: 0, returnedTetri: 0,
    preAuth: true, merchantReference: undefined, resultCode: undefined, cardMask: undefined, ...change,
  });
  let calls = 0;
  const railThat = (hold: () => Promise<ProviderPayment>) => new TbcRail({
    info: { mode: "mock", label: "simulator", lookupByMerchantReference: false },
    hold: () => { calls++; return hold(); },
    capture: async () => {}, cancel: async () => {}, details: async () => undefined,
  } satisfies Provider);
  const input = { payment_id: "pay_1", amount_tetri: 9_600, funding: card };

  assert.deepEqual(await railThat(async () => record()).executeHold(input), { outcome: "held", tbc_pay_id: "sim1" });
  for (const status of ["failed", "expired"] as const)
    assert.deepEqual(await railThat(async () => record({ status })).executeHold(input), { outcome: "declined" });
  assert.deepEqual(await railThat(async () => { throw new ProviderDeclined("decline_expired_card"); }).executeHold(input), { outcome: "declined" });

  const notOurs: Partial<ProviderPayment>[] = [
    { amountTetri: 9_601 }, { currency: "USD" }, { status: "processing" }, { status: "created" },
    { status: "succeeded", preAuth: false },          // charged outright: not the hold that was asked for
    { preAuth: false }, { providerPaymentId: "../admin" },
  ];
  for (const change of notOurs)
    await assert.rejects(railThat(async () => record(change)).executeHold(input), ProviderUncertain, JSON.stringify(change));
  await assert.rejects(railThat(async () => { throw new ProviderUncertain("timeout"); }).executeHold(input), ProviderUncertain);
  await assert.rejects(railThat(async () => { throw new Error("boom"); }).executeHold(input), /boom/);

  // Funding this rail cannot charge and amounts that are not whole tetri are refused without a call.
  calls = 0;
  const idle = railThat(async () => record());
  assert.deepEqual(await idle.executeHold({ ...input, funding: { kind: "solana_allowance", owner: "o", mint: "m" } }), { outcome: "declined" });
  for (const amount_tetri of [96.5, 0, -9_600, Number.NaN])
    assert.deepEqual(await idle.executeHold({ ...input, amount_tetri }), { outcome: "declined" });
  assert.equal(calls, 0);
});

test("capture, cancel and details: confirmed by the provider's record, refused before sending when they cannot apply", async t => {
  const { rail, sim } = await world(t);
  const hold = await rail.executeHold({ payment_id: "pay_a", amount_tetri: 9_600, funding: card });
  assert.equal(hold.outcome, "held");
  const tbc_pay_id = (hold as { tbc_pay_id: string }).tbc_pay_id;
  const a = (amount_tetri: number) => ({ payment_id: "pay_a", tbc_pay_id, amount_tetri });

  assert.deepEqual(await rail.details(tbc_pay_id), {
    tbc_pay_id, payment_id: "pay_a", status: "held", currency: "GEL", amount_tetri: 9_600, captured_tetri: 0,
    returned_tetri: 0, pre_auth: true, card_masked: MOCK_SAVED_CARD.cardMask,
  } satisfies RailRecord);
  assert.equal(await rail.details("simnope"), undefined);
  assert.equal(await rail.details("../admin/stats"), undefined);

  // Refused before anything is sent: a partial release, too much, another payment's id, no such payment.
  assert.deepEqual(await rail.cancel(a(100)), { outcome: "declined", reason: "not_submitted:release_must_be_full" });
  assert.deepEqual(await rail.capture(a(9_601)), { outcome: "declined", reason: "not_submitted:amount_exceeds_hold" });
  assert.deepEqual(await rail.capture({ ...a(9_600), payment_id: "pay_b" }), { outcome: "declined", reason: "not_submitted:reference_mismatch" });
  assert.deepEqual(await rail.capture({ ...a(9_600), tbc_pay_id: "simnope" }), { outcome: "declined", reason: "not_submitted:no_provider_record" });
  assert.deepEqual(await rail.capture(a(96.5)), { outcome: "declined", reason: "not_submitted:invalid_amount" });
  assert.deepEqual([sim.stats.completion, sim.stats.cancel], [0, 0]);

  const captured = await rail.capture(a(9_000));
  assert.deepEqual([captured.outcome, captured.outcome === "done" && captured.record.status, captured.outcome === "done" && captured.record.captured_tetri],
    ["done", "succeeded", 9_000]);
  assert.deepEqual(await rail.capture(a(9_000)), { outcome: "declined", reason: "not_submitted:provider_status:succeeded" });

  const refunded = await rail.cancel(a(4_000));
  assert.deepEqual([refunded.outcome, refunded.outcome === "done" && refunded.record.status, refunded.outcome === "done" && refunded.record.returned_tetri],
    ["done", "partially_returned", 4_000]);
  assert.deepEqual(await rail.cancel(a(5_001)), { outcome: "declined", reason: "not_submitted:amount_exceeds_refundable" });
  // The provider's own refusal (a second partial cancel on the transaction day) is a definite no.
  assert.deepEqual(await rail.cancel(a(1_000)), { outcome: "declined", reason: "decline_general" });
  // A lost answer is neither: it throws, and the caller must treat the refund as unknown.
  sim.advanceDay();
  sim.next("drop", "cancel");
  await assert.rejects(rail.cancel(a(1_000)), ProviderUncertain);
  assert.deepEqual([sim.stats.completion, sim.stats.cancel], [1, 3]);

  // A release is the full hold, confirmed by the returned amount.
  const second = await rail.executeHold({ payment_id: "pay_c", amount_tetri: 5_000, funding: card });
  const released = await rail.cancel({ payment_id: "pay_c", tbc_pay_id: (second as { tbc_pay_id: string }).tbc_pay_id, amount_tetri: 5_000 });
  assert.deepEqual([released.outcome, released.outcome === "done" && released.record.status, released.outcome === "done" && released.record.returned_tetri],
    ["done", "returned", 5_000]);
});

test("a callback settles a payment in doubt only from a provider record that names it, with the same amount", async t => {
  const w = await world(t);
  w.sim.next("drop");                                 // the hold happens at the provider; its answer is lost
  const lost = await w.pay(9_600);
  assert.equal(lost.status, "unknown");
  const payId = String(w.sim.findByMerchantPaymentId(lost.payment_id)!.payId);
  const deps = { rail: w.rail, bank: w.bank };

  for (const junk of [null, {}, { PaymentId: 7 }, { PaymentId: "simnope" }, { PaymentId: "../admin/stats" }, "text"])
    assert.deepEqual(await tbcCallback(deps, junk), { ok: true });
  const real = w.rail.details.bind(w.rail);
  const mismatches: Partial<RailRecord>[] = [
    { amount_tetri: 9_601 }, { currency: "USD" }, { status: "processing" }, { pre_auth: false }, { payment_id: "pay_someone_else" }, { payment_id: undefined },
  ];
  for (const change of mismatches)
    await tbcCallback({ bank: w.bank, rail: { details: async id => ({ ...(await real(id))!, ...change }) } }, { PaymentId: payId });
  assert.deepEqual([w.payment(lost.payment_id).state, w.left()], ["unknown", 30_000 - 9_600]);

  assert.deepEqual(await tbcCallback(deps, { PaymentId: payId }), { ok: true });
  const held = w.payment(lost.payment_id);
  assert.deepEqual([held.state, held.tbc_pay_id, w.left()], ["held", payId, 30_000 - 9_600]);

  // The same notification again changes nothing and writes nothing.
  const events = w.bank.recentEvents().length;
  await tbcCallback(deps, { PaymentId: payId });
  await tbcCallback(deps, { PaymentId: payId });
  assert.equal(w.bank.recentEvents().length, events);
  assert.equal(w.sim.stats.execution, 1);

  // A record that shows the hold failed is a definite decline: the budget comes back.
  w.sim.next("drop");
  const failed = await w.pay(1_000);
  const failedId = String(w.sim.findByMerchantPaymentId(failed.payment_id)!.payId);
  await tbcCallback({ bank: w.bank, rail: { details: async id => ({ ...(await real(id))!, status: "failed" }) } }, { PaymentId: failedId });
  assert.deepEqual([w.payment(failed.payment_id).state, w.left()], ["declined", 30_000 - 9_600]);
});

test("a callback that overtakes the answer to our own hold request waits for that answer", async t => {
  const w = await world(t, { sim: { autoCallback: true } });
  const handled: Promise<unknown>[] = [];
  w.sim.onCallback(id => handled.push(tbcCallback({ rail: w.rail, bank: w.bank }, { PaymentId: id })));

  const fine = await w.pay(2_000);                    // answered normally: the callback finds nothing in doubt
  w.sim.next("drop");
  const lost = await w.pay(9_600);
  assert.equal(lost.status, "unknown");
  while (handled.length < 2) await new Promise(resolve => setTimeout(resolve, 5));
  await Promise.all(handled);

  assert.deepEqual([w.payment(fine.payment_id).state, w.payment(lost.payment_id).state], ["held", "held"]);
  assert.deepEqual(w.payment(fine.payment_id).receipts.map(r => r.payload.state), ["reserved", "submitting", "held"]);
  assert.equal(w.sim.stats.execution, 2);
});
