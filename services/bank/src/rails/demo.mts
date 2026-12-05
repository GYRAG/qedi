// One command for the acceptance scenario. From the repository root:
//
//   node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts
//   node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts --recovery
//   node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts --json
//
// Real code: PaymentEngine and TbcClient (real HTTP requests to a loopback port).
// Simulator: MockTbc, a local stand-in for TBC Checkout. Nothing leaves this machine.
// FIXTURES: the shop quote (fixtures/fixture-shop.mts) and the authorization core
// (fixtures/fixture-core.mts). No model is called; the "analyst" is a function argument.
// The provider-call counts are read from the simulator, not from the engine.
// Every line marked "ok" or "FAILED" is a check; a failed check makes the exit code 1.
import assert from "node:assert/strict";
import { executeHold, requestPayment } from "./fixtures/fixture-core.mts";
import type { OrderView } from "./fixtures/fixture-core.mts";
import { hashOf } from "./fixtures/fixture-shared.mts";
import { DEMO_ADDRESS, DEMO_BASKET, createWorld } from "./fixtures/world.mts";
import { handleTbcCallback } from "./http-handlers.mts";
import { EngineError } from "./payment-engine.mts";
import type { Command } from "./payment-engine.mts";

const flags = new Set(process.argv.slice(2));
const asJson = flags.has("--json");
const say = (line = "") => { if (!asJson) console.log(line); };
const gel = (tetri: number | null) => (tetri === null ? "?" : `${(tetri / 100).toFixed(2)} GEL`);

let passed = 0;
const failed: string[] = [];
function check(label: string, actual: unknown, expected: unknown): void {
  try {
    assert.deepStrictEqual(actual, expected);
    passed += 1;
    say(`     ok      ${label}`);
  } catch {
    failed.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    say(`     FAILED  ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/** How the engine answered: "accepted", or its refusal code and reasons. */
async function answerOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "accepted";
  } catch (error) {
    if (error instanceof EngineError) return [error.code, ...error.reasons].join(" ");
    throw error;
  }
}

const w = await createWorld({ per_order_max_tetri: 10_000, over_limit: "decline" });
const moneyCalls = () => ({ execution: w.sim.stats.execution, completion: w.sim.stats.completion, cancel: w.sim.stats.cancel });

function showOrder(view: OrderView): void {
  const o = view.order;
  say(`     cart ${o.cart_id} at ${o.merchant_id}`);
  say(`     goods ${o.goods_total_tetri} + delivery ${o.delivery_fee_tetri} = ${o.total_tetri} tetri (${gel(o.total_tetri)}), per-order limit ${view.rule.per_order_max_tetri} tetri`);
  say(`     decision: ${view.decision.status}${view.decision.reasons.length ? ` [${view.decision.reasons.join(", ")}]` : ""}. ${view.decision.reason_text.en}`);
  const p = view.payment;
  say(p
    ? `     payment: ${p.state} | held ${p.held_tetri}, captured ${p.captured_tetri}, refunded ${p.refunded_tetri} tetri | ${p.provider.label} ref ${p.provider.payment_ref ?? "none"}`
    : "     payment: none. Nothing about this order was sent to the provider.");
}

let exitCode = 0;
try {
  const info = w.provider.info;
  say("Qedi payment engine: acceptance scenario");
  say(`Provider: ${info.label} (TBC_MODE=${info.mode}) at ${w.url}. No real money, no real card, no TBC host.`);
  say("SQLite: in memory, one connection shared by the fixture core and the engine. Amounts are integer tetri.");
  say("Real: PaymentEngine, TbcClient. Fixtures: shop quote, authorization core, analyst and customer identity.");
  say();

  say("A.  The customer's rule: at most 10000 tetri per order; over the limit declines.");
  say();

  say("B.  Quote 1: the basket with paid delivery.");
  const paid = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "paid", delivery_ref: DEMO_ADDRESS });
  const refused = await requestPayment(w.core, w.engine, { cart: paid, idempotency_key: "demo_request_1", key_id: w.key_id });
  const refusedView = w.core.orderView(w.engine, refused.payment_id);
  showOrder(refusedView);
  check("the backend's own sum is 9600 + 800 = 10400", [refusedView.order.goods_total_tetri, refusedView.order.delivery_fee_tetri, refusedView.order.total_tetri], [9600, 800, 10400]);
  check("decision is declined, reason OVER_PER_ORDER", [refused.status, refused.reasons], ["declined", ["OVER_PER_ORDER"]]);
  // The same order pushed at the engine directly, with claims a browser or a model could add.
  const forced = { ...w.core.command(refused.payment_id, "hold", "demo_forced_hold"), authorized: true, approval_id: "appr_invented" } as Command;
  check("engine refuses the declined order even with authorized=true and an invented approval id", await answerOf(w.engine.apply(forced)), "NOT_AUTHORIZED NO_AUTHORIZATION");
  check("requests of any kind seen by the provider", w.sim.requests.length, 0);
  check("budget counted against the key", w.core.counted(w.key_id), 0);
  say();

  say("C.  Quote 2: the same goods in the free delivery slot. A new cart, checked from scratch.");
  const free = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
  check("new cart id and new cart hash", [free.payload.id !== paid.payload.id, hashOf(free.payload) !== hashOf(paid.payload)], [true, true]);
  const approved = await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "demo_request_2", key_id: w.key_id });
  const pay = approved.payment_id;
  showOrder(w.core.orderView(w.engine, pay));
  check("decision is approved for 9600 tetri", [approved.status, approved.reasons, w.core.orderView(w.engine, pay).order.total_tetri], ["approved", [], 9600]);
  say();

  say("D.  One hold, then capture.");
  const held = w.core.orderView(w.engine, pay).payment!;
  check("payment state is held for 9600 tetri", [held.state, held.held_tetri, held.captured_tetri], ["held", 9600, 0]);
  check("provider saw exactly one execution, for 96.00 GEL", [moneyCalls(), w.sim.findByMerchantPaymentId(pay)?.amount], [{ execution: 1, completion: 0, cancel: 0 }, 96]);
  const again = await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "demo_request_2", key_id: w.key_id });
  check("the same request again returns the same decision", again, approved);
  const reuse = await requestPayment(w.core, w.engine, { cart: free, idempotency_key: "demo_request_3", key_id: w.key_id });
  check("the same cart under a new request id is declined", reuse.reasons, ["CART_ALREADY_USED"]);
  check("engine refuses a second hold on the consumed cart", await answerOf(w.engine.apply(w.core.command(pay, "hold", "demo_second_hold"))), "CART_ALREADY_USED");
  check("still one execution at the provider", moneyCalls().execution, 1);
  const captured = await w.engine.apply(w.core.command(pay, "capture", "demo_capture"));
  check("capture confirmed by the provider's record: state captured, 9600 tetri", [captured.operationStatus, captured.state, captured.capturedTetri], ["accepted", "captured", 9600]);
  say();

  say("E.  Refund: needs the analyst's confirmation, happens at most once.");
  const refund = w.core.command(pay, "refund", "demo_refund");
  check("refund without a confirmation is refused", await answerOf(w.engine.apply(refund)), "NOT_AUTHORIZED REFUND_NOT_CONFIRMED");
  check("no cancel request reached the provider", moneyCalls().cancel, 0);
  w.core.confirmRefund({ payment_id: pay, amount_tetri: 9600, analyst_id: "analyst_demo" });   // FIXTURE: unauthenticated argument
  const refunded = await w.engine.apply(refund);
  check("confirmed refund returns the captured 9600 tetri", [refunded.operationStatus, refunded.state, refunded.refundedTetri, refunded.replayed], ["accepted", "refunded", 9600, false]);
  const repeat = await w.engine.apply(refund);
  check("the same refund again returns the recorded result", repeat, { ...refunded, replayed: true });
  w.core.confirmRefund({ payment_id: pay, amount_tetri: 9600, analyst_id: "analyst_demo" });
  check("a second refund under a new id is refused even when confirmed", await answerOf(w.engine.apply(w.core.command(pay, "refund", "demo_refund_2"))), "AMOUNT_EXCEEDS_REFUNDABLE");
  check("provider saw exactly one cancel", moneyCalls().cancel, 1);
  say();

  say("F.  Final state.");
  const final = w.core.orderView(w.engine, pay);
  showOrder(final);
  check("final payment: refunded, captured 9600, refunded 9600, nothing left to refund, nothing unresolved",
    [final.payment!.state, final.payment!.captured_tetri, final.payment!.refunded_tetri, final.payment!.refundable_tetri, final.payment!.unresolved_operation],
    ["refunded", 9600, 9600, 0, null]);
  check("money-moving requests seen by the provider in total", moneyCalls(), { execution: 1, completion: 1, cancel: 1 });
  check("receipts, one per confirmed state", final.receipts.map(receipt => receipt.state), ["held", "captured", "refunded"]);
  check("budget counted against the key after the refund", w.core.counted(w.key_id), 0);
  say(`     provider traffic in total: ${w.sim.requests.length} HTTP requests (${w.sim.stats.token} token, ${w.sim.stats.execution} execution, ${w.sim.stats.completion} completion, ${w.sim.stats.cancel} cancel, ${w.sim.stats.details} detail reads)`);
  say("     console feed events for this payment:");
  for (const event of final.events)
    say(`       #${event.seq} ${event.kind} ${String(event.data.action)} ${String(event.data.amount_tetri)} tetri: ${event.data.rejected
      ? `refused before dispatch (${String(event.data.error)})` : `${String(event.data.operation_status)} -> ${String(event.data.state)}`}`);

  let recovery: OrderView | undefined;
  if (flags.has("--recovery")) {
    say();
    say("G.  Recovery: the provider takes the hold, the response is lost.");
    w.sim.next("drop");                                   // simulator switch: charge happens, connection is cut
    const before = w.sim.stats.execution;
    const quote = w.shop.createCheckout({ items: DEMO_BASKET, delivery: "free_slot", delivery_ref: DEMO_ADDRESS });
    const lost = await requestPayment(w.core, w.engine, { cart: quote, idempotency_key: "demo_request_4", key_id: w.key_id });
    const lostView = w.core.orderView(w.engine, lost.payment_id);
    showOrder(lostView);
    check("decision is unknown, not declined; the budget stays counted", [lost.status, lostView.payment!.state, w.core.counted(w.key_id)], ["unknown", "unknown", 9600]);
    check("the unresolved operation is visible", [lostView.payment!.unresolved_operation?.action, lostView.payment!.unresolved_operation?.status], ["hold", "unknown"]);
    check("no receipt was written for an unconfirmed result", lostView.receipts.length, 0);
    await executeHold(w.core, w.engine, lost.payment_id);
    check("asking again sends nothing new", w.sim.stats.execution, before + 1);
    check("a restart sweep leaves it unknown", w.engine.recover().map(op => op.status), ["unknown"]);
    // TBC's documented way back: a callback that carries only the payment id. The engine
    // then reads the payment's details and matches reference, amount and currency.
    const providerId = String(w.sim.findByMerchantPaymentId(lost.payment_id)!.payId);   // the simulator knows its own id
    await handleTbcCallback(w.engine, { PaymentId: "sim-invented-id" });
    check("a callback for a payment the provider does not have changes nothing", w.engine.getPayment(lost.payment_id)!.state, "unknown");
    await handleTbcCallback(w.engine, { PaymentId: providerId });
    await handleTbcCallback(w.engine, { PaymentId: providerId });   // duplicate notification
    recovery = w.core.orderView(w.engine, lost.payment_id);
    check("callback plus the provider's own record resolves it to held, once", [recovery.payment!.state, recovery.payment!.held_tetri, recovery.receipts.map(r => r.state)], ["held", 9600, ["held"]]);
    const released = await w.engine.apply(w.core.command(lost.payment_id, "release", "demo_release"));
    check("the hold is released, never captured, and the budget is free", [released.state, released.capturedTetri, w.core.counted(w.key_id)], ["released", 0, 0]);
    check("one execution and one cancel for this order, no second charge", [w.sim.stats.execution, w.sim.stats.cancel], [before + 1, 2]);
    recovery = w.core.orderView(w.engine, lost.payment_id);
  }

  say();
  say(failed.length ? `RESULT: ${failed.length} of ${passed + failed.length} checks FAILED` : `RESULT: all ${passed} checks passed`);
  if (asJson) {
    console.log(JSON.stringify({
      provider: { mode: info.mode, label: info.label },
      provider_calls: { ...w.sim.stats, http_requests: w.sim.requests.length },
      checks: { passed, failed },
      declined_order: refusedView,
      order: final,
      ...(recovery ? { recovered_order: recovery } : {}),
    }, null, 2));
  }
  if (failed.length) exitCode = 1;
} finally {
  await w.close();
}
process.exitCode = exitCode;
