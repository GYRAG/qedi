// Direct account payment: a rule funded by a linked account ("tbc_account"), with no card on file,
// through the real bank (createBank: agent signature, spending checks, reservation, state machine,
// signed receipts) and the account simulator over HTTP. The Checkout simulator runs on the same
// port, so every test can also show that nothing reached it.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, type TestContext } from "node:test";
import { verify } from "@qedi/shared/node";
import { createBank } from "../bank";
import { baseRule, item, makeDeps } from "../test-helpers";
import { MOCK_TEST_ACCOUNT, MockAccountClient } from "./account-simulator";
import { TbcRail, createRail } from "./rail";
import { MOCK_SAVED_CARD, startMockTbc } from "./tbc-simulator";

const account = { kind: "tbc_account", account_id: MOCK_TEST_ACCOUNT.accountId, masked: MOCK_TEST_ACCOUNT.masked } as const;
const CARD_WORDS = /rec_?id|card|pan\b/i;

async function world(t: TestContext, options: { rule?: object; timeoutMs?: number } = {}) {
  const mock = await startMockTbc({ timeoutMs: options.timeoutMs });
  const k = makeDeps();
  const rail = new TbcRail(mock.provider, mock.accounts);
  const bank = createBank({ ...k.deps, rail });
  const { key_id } = bank.createRule({ rule: { ...baseRule, funding: account, ...options.rule }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  t.after(async () => { k.deps.db.close(); await mock.close(); });
  const food = (tetri: number) => k.request(k.makeCart([item("food", tetri)]));
  return {
    ...k, bank, rail, key_id, sim: mock.sim, accounts: mock.sim.accounts, food,
    pay: (tetri: number) => bank.requestPayment(key_id, food(tetri)),
    payment: (id: string) => bank.listPayments().find(p => p.id === id)!,
    left: () => bank.limits(key_id).remaining.period_tetri!,   // baseRule: 30,000 tetri a month
  };
}

test("a linked account and no card: the limit and the agent signature decide first, then exactly one account hold with no card reference", async t => {
  const w = await world(t, { rule: { per_order_max_tetri: 10_000 } });

  // Over the per-order limit: refused by the bank's own check.
  const over = await w.pay(10_400);
  assert.deepEqual([over.status, over.reasons], ["declined", ["OVER_PER_ORDER"]]);
  // Signed by a key that is not the agent's: refused by the bank's Ed25519 check.
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const forged = await w.bank.requestPayment(w.key_id, w.request(w.makeCart([item("food", 500)]), {}, stranger));
  assert.deepEqual([forged.status, forged.reasons], ["declined", ["BAD_AGENT_SIGNATURE"]]);
  assert.deepEqual([w.accounts.requests.length, w.sim.requests.length], [0, 0]);    // neither simulator heard a thing

  const request = w.food(9_600);
  const approved = await w.bank.requestPayment(w.key_id, request);
  assert.deepEqual([approved.status, approved.reasons], ["approved", []]);

  // Exactly one request reached the account simulator, and it names an account, an amount and our payment. Nothing else.
  assert.deepEqual(w.accounts.stats, { hold: 1, capture: 0, release: 0, details: 0 });
  assert.equal(w.accounts.requests.length, 1);
  const sent = w.accounts.requests[0]!;
  assert.deepEqual([sent.method, sent.path], ["POST", "/account-sim/v1/holds"]);
  assert.deepEqual(sent.body, { accountId: "[accountId]", amountTetri: 9_600, currency: "GEL", merchantPaymentId: approved.payment_id });
  assert.doesNotMatch(JSON.stringify(w.accounts.requests), CARD_WORDS);
  // The Checkout simulator, the only place a recId could go, received nothing: not even a token request.
  assert.equal(w.sim.requests.length, 0);
  assert.deepEqual([w.sim.stats.token, w.sim.stats.execution], [0, 0]);

  const held = w.accounts.findByMerchantPaymentId(approved.payment_id)!;
  assert.deepEqual([held.status, held.amountTetri, held.currency], ["held", 9_600, "GEL"]);
  const payment = w.payment(approved.payment_id);
  assert.deepEqual([payment.state, payment.amount_tetri, payment.tbc_pay_id, payment.rail], ["held", 9_600, held.holdId, "simulator"]);
  assert.deepEqual(payment.receipts.map(r => r.payload.state), ["reserved", "submitting", "held"]);
  for (const receipt of payment.receipts) assert.ok(verify(receipt, "qedi/receipt/v1", w.keys.bank.publicKey));
  assert.equal(w.left(), 30_000 - 9_600);
  // The account id went to the account simulator and is shown nowhere; no card reference exists at all.
  const shown = JSON.stringify([w.bank.listRules(), w.bank.listPayments(), w.bank.recentEvents(), w.accounts.requests]);
  assert.ok(!shown.includes(MOCK_TEST_ACCOUNT.accountId) && !shown.includes(MOCK_SAVED_CARD.recId));

  // The same request again is the same decision and sends nothing.
  assert.deepEqual(await w.bank.requestPayment(w.key_id, request), approved);
  assert.equal(w.accounts.stats.hold, 1);
});

test("an account hold whose answer is lost stays unknown with its reservation and is never sent again; a refusal frees the budget", async t => {
  const w = await world(t, { timeoutMs: 300 });

  for (const outcome of ["drop", "timeout", "error_500", "drop_request"] as const) {
    const before = { holds: w.accounts.stats.hold, left: w.left() };
    w.accounts.next(outcome);
    const request = w.food(700);
    const decision = await w.bank.requestPayment(w.key_id, request);
    assert.deepEqual([decision.status, w.payment(decision.payment_id).state], ["unknown", "unknown"], outcome);
    assert.equal(w.left(), before.left - 700, outcome);                       // the reservation stays
    assert.deepEqual(await w.bank.requestPayment(w.key_id, request), decision, outcome);
    const reached = outcome === "drop" || outcome === "timeout" ? 1 : 0;      // the other two never got as far as a hold
    assert.equal(w.accounts.stats.hold, before.holds + reached, outcome);     // and the retry added none
  }

  const left = w.left();
  w.accounts.next("decline");
  const refused = await w.pay(700);
  assert.deepEqual([refused.status, refused.reasons, w.payment(refused.payment_id).state], ["declined", ["PAYMENT_DECLINED"], "declined"]);
  assert.equal(w.left(), left);
  assert.equal(w.sim.requests.length, 0);
});

test("an account the simulator does not know is refused, as is more than the account holds", async t => {
  const stranger = await world(t, { rule: { funding: { ...account, account_id: "mockacct0000000000000000000000000002" } } });
  const refused = await stranger.pay(700);
  assert.deepEqual([refused.status, refused.reasons], ["declined", ["PAYMENT_DECLINED"]]);
  assert.equal(stranger.left(), 30_000);

  const w = await world(t, { rule: { period: { kind: "month", budget_tetri: 500_000 } } });
  const tooMuch = await w.pay(MOCK_TEST_ACCOUNT.balanceTetri + 100);          // within the rule, beyond the balance
  assert.deepEqual([tooMuch.status, tooMuch.reasons], ["declined", ["PAYMENT_DECLINED"]]);
  assert.equal(w.accounts.findByMerchantPaymentId(tooMuch.payment_id), undefined);
});

test("on the rail: capture, refund and release of an account hold; a card rule still goes to Checkout; without an account provider nothing is sent", async t => {
  const w = await world(t);
  const first = await w.pay(4_000);
  const hold = { payment_id: first.payment_id, tbc_pay_id: w.payment(first.payment_id).tbc_pay_id! };
  const captured = await w.rail.capture({ ...hold, amount_tetri: 3_500 });
  assert.ok(captured.outcome === "done" && captured.record.status === "succeeded" && captured.record.captured_tetri === 3_500);
  const refunded = await w.rail.cancel({ ...hold, amount_tetri: 1_000 });
  assert.ok(refunded.outcome === "done" && refunded.record.status === "partially_returned" && refunded.record.returned_tetri === 1_000);
  assert.equal((await w.rail.cancel({ ...hold, amount_tetri: 3_000 })).outcome, "declined");   // more than is left to refund

  const second = await w.pay(2_000);
  const other = { payment_id: second.payment_id, tbc_pay_id: w.payment(second.payment_id).tbc_pay_id! };
  assert.equal((await w.rail.cancel({ ...other, amount_tetri: 1_000 })).outcome, "declined");  // a hold is released whole
  const released = await w.rail.cancel({ ...other, amount_tetri: 2_000 });
  assert.ok(released.outcome === "done" && released.record.status === "returned");
  assert.equal((await w.rail.details(other.tbc_pay_id))?.payment_id, second.payment_id);
  assert.equal(w.sim.requests.length, 0);             // every one of those went to the account simulator

  // The same rail still sends a saved card to Checkout, with its recId, and nothing to the account simulator.
  const before = w.accounts.requests.length;
  const cardHold = await w.rail.executeHold({ payment_id: "pay_card_1", amount_tetri: 900,
    funding: { kind: "tbc_saved_card", rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } });
  assert.equal(cardHold.outcome, "held");
  assert.deepEqual([w.sim.stats.execution, w.accounts.requests.length], [1, before]);

  // A rail with no account provider (any mode but mock) declines account funding without sending anything.
  const mock = await startMockTbc();
  t.after(() => mock.close());
  assert.deepEqual(await new TbcRail(mock.provider).executeHold({ payment_id: "pay_acct_1", amount_tetri: 900, funding: account }), { outcome: "declined" });
  assert.deepEqual([mock.sim.requests.length, mock.sim.accounts.requests.length], [0, 0]);
  assert.throws(() => createRail({ TBC_MODE: "live" }));
});

test("with nobody listening the hold was never submitted, so it is a definite refusal", async () => {
  const mock = await startMockTbc();
  await mock.close();                                 // the port is now closed
  const client = new MockAccountClient(mock.url, 500);
  await assert.rejects(
    client.hold({ paymentId: "pay_acct_2", amountTetri: 900, currency: "GEL", fundingRef: MOCK_TEST_ACCOUNT.accountId }),
    { name: "ProviderDeclined", code: "not_submitted:connection_refused" });
});
