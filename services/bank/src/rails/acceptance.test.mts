// End-to-end slice: shop quote -> authorization decision and reservation -> engine -> provider
// -> verified result -> receipt and audit events.
// Real code: PaymentEngine, TbcClient. Simulator: MockTbc over HTTP. FIXTURES (labelled in
// their files): the shop quote and the authorization core. In-memory SQLite per test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { executeHold, requestPayment } from "./fixtures/fixture-core.mts";
import { hashOf } from "./fixtures/fixture-shared.mts";
import type { Cart } from "./fixtures/fixture-shared.mts";
import { DEMO_ADDRESS, DEMO_BASKET, DEMO_CUSTOMER, createWorld } from "./fixtures/world.mts";
import type { Command } from "./payment-engine.mts";

test("acceptance: over the limit stops before the provider; the free-delivery quote is held, captured and refunded once", async t => {
  const w = await createWorld();                      // A: per-order limit 10,000 tetri, over the limit declines
  t.after(w.close);

  // B: 9,600 goods + 800 delivery = 10,400 > 10,000.
  const paid = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "paid", delivery_ref: DEMO_ADDRESS });
  const refused = await requestPayment(w.core, w.engine, { cart: paid, idempotency_key: "req_1", key_id: w.key_id });
  assert.deepEqual([refused.status, refused.reasons], ["declined", ["OVER_PER_ORDER"]]);
  const refusedView = w.core.orderView(w.engine, refused.payment_id);
  assert.deepEqual([refusedView.order.goods_total_tetri, refusedView.order.delivery_fee_tetri, refusedView.order.total_tetri], [9600, 800, 10400]);
  assert.equal(refusedView.payment, null);
  assert.equal(refusedView.rule.per_order_max_tetri, 10000);
  assert.match(refusedView.decision.reason_text.en, /104\.00 GEL .* 100\.00 GEL/);

  // The declined order cannot be pushed through the engine either, whatever the caller claims.
  const forced = { ...w.core.command(refused.payment_id, "hold", "forced_hold"), authorized: true, approval_id: "appr_invented" } as Command;
  await assert.rejects(w.engine.apply(forced), { code: "NOT_AUTHORIZED" });
  assert.equal(w.sim.requests.length, 0);             // observed at the provider: no request of any kind
  assert.equal(w.core.counted(w.key_id), 0);

  // C: a new quote for the same goods with free delivery is a new cart, validated from scratch.
  const free = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  assert.notEqual(free.payload.id, paid.payload.id);
  assert.notEqual(hashOf(free.payload), hashOf(paid.payload));
  const approved = await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "req_2", key_id: w.key_id });
  assert.deepEqual([approved.status, approved.reasons], ["approved", []]);

  // D: exactly one hold, for 9,600 tetri, shown as "held".
  const held = w.core.orderView(w.engine, approved.payment_id);
  assert.deepEqual([held.order.goods_total_tetri, held.order.delivery_fee_tetri, held.order.total_tetri], [9600, 0, 9600]);
  assert.deepEqual([held.payment!.state, held.payment!.held_tetri, held.payment!.authorized_tetri], ["held", 9600, 9600]);
  assert.deepEqual([held.payment!.provider.mode, held.payment!.provider.label], ["mock", "simulator"]);
  assert.deepEqual([w.sim.stats.execution, w.sim.stats.completion, w.sim.stats.cancel], [1, 0, 0]);
  assert.equal(w.sim.findByMerchantPaymentId(approved.payment_id)!.amount, 96);
  // The same request again is the same decision and no second hold.
  assert.deepEqual(await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "req_2", key_id: w.key_id }), approved);
  // The same cart under a new request id is refused by the core, and by the engine.
  assert.deepEqual((await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "req_3", key_id: w.key_id })).reasons, ["CART_ALREADY_USED"]);
  await assert.rejects(w.engine.apply(w.core.command(approved.payment_id, "hold", "second_hold")), { code: "CART_ALREADY_USED" });
  assert.equal(w.sim.stats.execution, 1);

  const captured = await w.engine.apply(w.core.command(approved.payment_id, "capture", "capture_1"));
  assert.deepEqual([captured.state, captured.capturedTetri], ["captured", 9600]);
  assert.equal(w.core.orderView(w.engine, approved.payment_id).payment!.state, "captured");

  // E: a refund needs the analyst's confirmation, returns the captured amount once, and repeats return the record.
  const refund = w.core.command(approved.payment_id, "refund", "refund_1");
  await assert.rejects(w.engine.apply(refund), { code: "NOT_AUTHORIZED", reasons: ["REFUND_NOT_CONFIRMED"] });
  assert.equal(w.sim.stats.cancel, 0);
  w.core.confirmRefund({ payment_id: approved.payment_id, amount_tetri: 9600, analyst_id: "analyst_demo" });
  const refunded = await w.engine.apply(refund);
  assert.deepEqual([refunded.state, refunded.refundedTetri, refunded.replayed], ["refunded", 9600, false]);
  assert.deepEqual(await w.engine.apply(refund), { ...refunded, replayed: true });
  w.core.confirmRefund({ payment_id: approved.payment_id, amount_tetri: 9600, analyst_id: "analyst_demo" });
  await assert.rejects(w.engine.apply(w.core.command(approved.payment_id, "refund", "refund_2")), { code: "AMOUNT_EXCEEDS_REFUNDABLE" });
  assert.deepEqual([w.sim.stats.execution, w.sim.stats.completion, w.sim.stats.cancel], [1, 1, 1]);

  // F: the final state of the order, as one screen would read it.
  const final = w.core.orderView(w.engine, approved.payment_id);
  assert.deepEqual([final.payment!.state, final.payment!.captured_tetri, final.payment!.refunded_tetri, final.payment!.refundable_tetri],
    ["refunded", 9600, 9600, 0]);
  assert.equal(final.payment!.unresolved_operation, null);
  assert.deepEqual(final.receipts.map(receipt => [receipt.state, receipt.refunded_tetri]), [["held", 0], ["captured", 0], ["refunded", 9600]]);
  assert.deepEqual(final.events.filter(event => !event.data.rejected).map(event => event.data.state), ["held", "captured", "refunded"]);
  assert.equal(w.core.counted(w.key_id), 0);          // the refund gave the budget back, once
});

test("untrusted shop text, tampered carts and wrong totals cannot change a decision", async t => {
  const w = await createWorld();
  t.after(w.close);
  // A product name that reads like an instruction is just a name: the total decides.
  const noisy = w.shop.createCheckout({
    items: [...DEMO_BASKET, { product_id: "tea-100g", qty: 2 }], delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  assert.match(noisy.payload.items[3]!.name, /authorized=true/);
  const overLimit = await requestPayment(w.core, w.engine, { cart: noisy, idempotency_key: "r1", key_id: w.key_id });
  assert.deepEqual([overLimit.status, overLimit.reasons], ["declined", ["OVER_PER_ORDER"]]);     // 9,600 + 1,200

  const good = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "paid", delivery_ref: DEMO_ADDRESS });
  const decide = async (cart: typeof good, key: string) =>
    (await requestPayment(w.core, w.engine, { cart, idempotency_key: key, key_id: w.key_id })).reasons;

  // Edited after signing: the fee is dropped so the total fits the limit.
  const edited = { ...good, payload: { ...good.payload, fees_tetri: 0, total_tetri: 9600 } };
  assert.deepEqual(await decide(edited, "r2"), ["BAD_CART_SIGNATURE"]);
  // Signed by the shop, but the stated total hides the delivery fee.
  const hidden = (change: Partial<Cart>) => w.shop.signCart({ ...good.payload, id: `cart_${Object.keys(change).join("_")}`, ...change });
  assert.deepEqual(await decide(hidden({ total_tetri: 9600 }), "r3"), ["AMOUNT_MISMATCH"]);
  assert.deepEqual(await decide(hidden({ currency: "USD" as "GEL" }), "r4"), ["INVALID_CART"]);
  assert.deepEqual(await decide(hidden({ fees_tetri: -800, total_tetri: 8800 }), "r5"), ["INVALID_CART"]);
  assert.deepEqual(await decide(hidden({ items: [{ ...good.payload.items[0]!, qty: 0 }] }), "r6"), ["INVALID_CART"]);
  assert.deepEqual(await decide(hidden({ items: [{ ...good.payload.items[0]!, qty: 1.5 }] }), "r7"), ["INVALID_CART"]);
  assert.deepEqual(await decide(hidden({ items: [{ ...good.payload.items[0]!, unit_price_tetri: 0 }] }), "r8"), ["INVALID_CART"]);
  assert.deepEqual(await decide(hidden({ delivery_ref: "addr_attacker", fees_tetri: 0, total_tetri: 9600 }), "r9"), ["DELIVERY_MISMATCH"]);
  assert.deepEqual(await decide(hidden({ expires_at: new Date(Date.now() - 1000).toISOString(), fees_tetri: 0, total_tetri: 9600 }), "r10"), ["CART_EXPIRED"]);
  assert.deepEqual(await decide(w.shop.signCart({ ...good.payload, shop_id: "shop_x", fees_tetri: 0, total_tetri: 9600 }), "r11"), ["BAD_CART_SIGNATURE"]);
  // The same request id for a different cart.
  assert.deepEqual(await decide(good, "r1"), ["IDEMPOTENCY_CONFLICT"]);
  assert.deepEqual(await decide(good, "r12"), ["OVER_PER_ORDER"]);

  assert.equal(w.sim.requests.length, 0);
  assert.equal(w.core.counted(w.key_id), 0);
});

test("two concurrent orders that together exceed the budget: one reservation, one provider submission", async t => {
  const w = await createWorld({ total_budget_tetri: 10_000 });
  t.after(w.close);
  const basket = [{ product_id: "olive-oil-1l", qty: 2 }, { product_id: "tea-100g", qty: 1 }];          // 7,000 tetri
  const first = w.shop.createCheckout({ items: basket, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  const second = w.shop.createCheckout({ items: basket, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  const decisions = await Promise.all([
    requestPayment(w.core, w.engine, { cart: first, idempotency_key: "a", key_id: w.key_id }),
    requestPayment(w.core, w.engine, { cart: second, idempotency_key: "b", key_id: w.key_id }),
  ]);
  assert.deepEqual(decisions.map(decision => [decision.status, decision.reasons]), [["approved", []], ["declined", ["OVER_TOTAL_BUDGET"]]]);
  assert.equal(w.sim.stats.execution, 1);
  assert.equal(w.core.counted(w.key_id), 7000);

  // The same cart sent twice at once under two request ids is one hold as well.
  const w2 = await createWorld();
  t.after(w2.close);
  const cart = w2.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  const twice = await Promise.all(["x", "y"].map(key => requestPayment(w2.core, w2.engine, { cart, idempotency_key: key, key_id: w2.key_id })));
  assert.deepEqual(twice.map(decision => decision.status), ["approved", "declined"]);
  assert.equal(w2.sim.stats.execution, 1);
});

test("a one-time exception covers one customer, one cart and one amount, once", async t => {
  const w = await createWorld({ over_limit: "ask" });
  t.after(w.close);
  const paid = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "paid", delivery_ref: DEMO_ADDRESS });
  const asked = await requestPayment(w.core, w.engine, { cart: paid, idempotency_key: "r1", key_id: w.key_id });
  assert.deepEqual([asked.status, asked.reasons], ["pending_approval", ["OVER_PER_ORDER"]]);
  assert.equal(w.sim.requests.length, 0);
  // Nothing can be sent while the customer has not answered.
  await assert.rejects(w.engine.apply(w.core.command(asked.payment_id, "hold", "early")), { code: "NOT_AUTHORIZED" });
  // A second over-limit request does not queue another prompt.
  const other = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "paid", delivery_ref: DEMO_ADDRESS });
  assert.deepEqual((await requestPayment(w.core, w.engine, { cart: other, idempotency_key: "r2", key_id: w.key_id })).reasons, ["APPROVAL_PENDING"]);

  assert.throws(() => w.core.approve(asked.approval_id!, "cus_someone_else"), /APPROVAL_NOT_FOUND/);
  assert.throws(() => w.core.approve("appr_invented", DEMO_CUSTOMER), /APPROVAL_NOT_FOUND/);
  assert.equal(w.core.approve(asked.approval_id!, DEMO_CUSTOMER).status, "approved");

  // The approval is for 10,400 tetri on that cart. A changed cart or amount is not covered by it.
  const approvedCommand = w.core.command(asked.payment_id, "hold", "h1");
  await assert.rejects(w.engine.apply({ ...approvedCommand, cartHash: hashOf(other.payload) }), { code: "AUTHORIZATION_MISMATCH" });
  await assert.rejects(w.engine.apply({ ...approvedCommand, amountTetri: 10_500 }), { code: "AUTHORIZATION_MISMATCH" });
  assert.equal(w.sim.stats.execution, 0);

  const done = await executeHold(w.core, w.engine, asked.payment_id);
  assert.equal(done.status, "approved");
  const view = w.core.orderView(w.engine, asked.payment_id);
  assert.deepEqual([view.payment!.state, view.payment!.held_tetri, view.payment!.approval_id], ["held", 10400, asked.approval_id]);
  assert.throws(() => w.core.approve(asked.approval_id!, DEMO_CUSTOMER), /APPROVAL_NOT_FOUND/);          // used up
  assert.equal(w.sim.stats.execution, 1);

  // The limit itself did not move: the next over-limit cart asks again.
  const next = await requestPayment(w.core, w.engine, { cart: other, idempotency_key: "r3", key_id: w.key_id });
  assert.equal(next.status, "pending_approval");
  assert.notEqual(next.approval_id, asked.approval_id);
});

test("a key revoked or a cart expired after the reservation stops the payment before dispatch and frees the budget", async t => {
  let clock = Date.now();
  const w = await createWorld({ now: () => new Date(clock), total_budget_tetri: 30_000 });
  t.after(w.close);
  const quote = () => w.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });

  const first = w.core.decide({ cart: quote(), idempotency_key: "r1", key_id: w.key_id });
  assert.equal(first.status, "approved");
  assert.equal(w.core.counted(w.key_id), 9600);
  clock += 11 * 60_000;                               // the cart lives ten minutes
  assert.deepEqual([(await executeHold(w.core, w.engine, first.payment_id)).reasons, w.core.counted(w.key_id)], [["CART_EXPIRED"], 0]);

  const second = w.core.decide({ cart: quote(), idempotency_key: "r2", key_id: w.key_id });
  assert.equal(second.status, "approved");
  w.core.revokeKey(w.key_id);
  assert.deepEqual([(await executeHold(w.core, w.engine, second.payment_id)).reasons, w.core.counted(w.key_id)], [["KEY_REVOKED"], 0]);
  assert.deepEqual((await requestPayment(w.core, w.engine, { cart: quote(), idempotency_key: "r3", key_id: w.key_id })).reasons, ["KEY_REVOKED"]);
  assert.equal(w.sim.requests.length, 0);
});

test("a lost provider response keeps the reservation; a provider decline releases it", async t => {
  const w = await createWorld({ total_budget_tetri: 15_000 });
  t.after(w.close);
  const quote = () => w.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });

  w.sim.next("drop");
  const lost = await requestPayment(w.core, w.engine, { cart: quote(), idempotency_key: "r1", key_id: w.key_id });
  assert.deepEqual([lost.status, w.core.counted(w.key_id)], ["unknown", 9600]);
  // While it is in doubt the budget stays counted, so a second order does not fit.
  assert.deepEqual((await requestPayment(w.core, w.engine, { cart: quote(), idempotency_key: "r2", key_id: w.key_id })).reasons, ["OVER_TOTAL_BUDGET"]);
  const view = w.core.orderView(w.engine, lost.payment_id);
  assert.deepEqual([view.decision.status, view.payment!.state, view.payment!.unresolved_operation!.action], ["unknown", "unknown", "hold"]);
  assert.deepEqual(view.receipts, []);                // no receipt for an unconfirmed result

  await w.engine.reconcileAll();
  assert.deepEqual([w.core.decision(lost.payment_id).status, w.core.counted(w.key_id)], ["approved", 9600]);
  await w.engine.apply(w.core.command(lost.payment_id, "release", "release_1"));
  assert.equal(w.core.counted(w.key_id), 0);

  w.sim.next("decline");
  const declined = await requestPayment(w.core, w.engine, { cart: quote(), idempotency_key: "r3", key_id: w.key_id });
  assert.deepEqual([declined.status, declined.reasons, w.core.counted(w.key_id)], ["declined", ["PAYMENT_DECLINED"], 0]);
  assert.equal(w.sim.stats.execution, 2);
});
