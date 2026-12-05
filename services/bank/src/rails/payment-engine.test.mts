import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PaymentEngine, type Command } from "./payment-engine.mts";
import { MockRail } from "./mock-rail.mts";

const hold: Command = { operationId: "hold1", action: "hold", paymentId: "pay1", cartId: "cart1",
  merchantId: "shop_a", currency: "GEL", amountTetri: 9600 };
const capture: Command = { ...hold, action: "capture", operationId: "capture1", amountTetri: 9000 };
const refund: Command = { ...hold, action: "refund", operationId: "refund1", amountTetri: 4000 };

function setup(t: { after(fn: () => void): void }) {
  const bank = new DatabaseSync(":memory:");
  const provider = new DatabaseSync(":memory:");
  t.after(() => { bank.close(); provider.close(); });
  const rail = new MockRail(provider);
  return { engine: new PaymentEngine(bank, rail), rail };
}

test("partial capture, partial refund, duplicate refund and remaining refundable balance", async t => {
  const {engine, rail} = setup(t);
  assert.equal((await engine.apply(hold)).state, "held");
  assert.equal((await engine.apply(capture)).capturedTetri, 9000);
  assert.equal((await engine.apply(refund)).refundedTetri, 4000);
  assert.equal((await engine.apply(refund)).refundedTetri, 4000);
  await assert.rejects(engine.apply({...refund, operationId:"over", amountTetri:5001}), /INVALID_TRANSITION/);
  assert.equal((await engine.apply({...refund, operationId:"rest", amountTetri:5000})).refundedTetri, 9000);
  assert.equal(rail.calls, 4);
});

test("concurrent hold, cart replay and conflicting request never send a second hold", async t => {
  const {engine, rail} = setup(t);
  const [first, second] = await Promise.all([engine.apply(hold), engine.apply(hold)]);
  assert.equal(first.state, "held");
  assert.equal(second.state, "unknown");
  await assert.rejects(engine.apply({...hold,amountTetri:9601}), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(engine.apply({...hold,operationId:"hold2",paymentId:"pay2"}), /CART_ALREADY_USED/);
  assert.equal(rail.calls, 1);
});

test("definite decline and hold release are distinct terminal outcomes", async t => {
  const {engine, rail} = setup(t);
  rail.next = "decline";
  assert.equal((await engine.apply(hold)).state, "declined");
  await assert.rejects(engine.apply(capture), /INVALID_TRANSITION/);
  const other = {...hold, paymentId:"pay2", cartId:"cart2", operationId:"hold2"};
  await engine.apply(other);
  assert.equal((await engine.apply({...other,operationId:"release",action:"release"})).state, "released");
  await assert.rejects(engine.apply({...other,operationId:"capture2",action:"capture"}), /INVALID_TRANSITION/);
});

test("wrong merchant, currency, fractional amounts and excess capture never reach provider", async t => {
  const {engine, rail} = setup(t);
  await assert.rejects(engine.apply({...hold,currency:"USD"} as unknown as Command), /INVALID_COMMAND/);
  await assert.rejects(engine.apply({...hold,amountTetri:1.5}), /INVALID_COMMAND/);
  await engine.apply(hold);
  await assert.rejects(engine.apply({...capture,merchantId:"other"}), /PAYMENT_MISMATCH/);
  await assert.rejects(engine.apply({...capture,amountTetri:9601}), /INVALID_TRANSITION/);
  assert.equal(rail.calls, 1);
});

test("lost refund response blocks further operations until matching provider evidence arrives", async t => {
  const {engine, rail} = setup(t);
  await engine.apply(hold);
  await engine.apply(capture);
  rail.next = "drop";
  assert.equal((await engine.apply(refund)).state, "unknown");
  await assert.rejects(engine.apply({...refund,operationId:"new"}), /UNRESOLVED/);
  const lookup = rail.lookup.bind(rail);
  rail.lookup = async () => ({...refund,merchantId:"wrong",outcome:"accepted"});
  assert.equal((await engine.reconcile("refund1")).state, "unknown");
  rail.lookup = lookup;
  assert.equal((await engine.reconcile("refund1")).refundedTetri, 4000);
  assert.equal((await engine.reconcile("refund1")).refundedTetri, 4000);
  assert.equal(rail.calls, 3);
});

test("lost hold survives a database restart and reconciliation never resubmits", async () => {
  const dir = mkdtempSync(join(tmpdir(),"qedi-rails-"));
  const file = join(dir,"bank.db");
  const provider = new DatabaseSync(":memory:");
  let bank = new DatabaseSync(file);
  try {
    const rail = new MockRail(provider);
    rail.next = "drop";
    assert.equal((await new PaymentEngine(bank,rail).apply(hold)).state,"unknown");
    bank.close();
    bank = new DatabaseSync(file);
    const restarted = new PaymentEngine(bank,rail);
    assert.equal((await restarted.apply(hold)).state,"unknown");
    assert.equal((await restarted.reconcile("hold1")).state,"held");
    assert.equal(rail.calls,1);
  } finally {
    bank.close();
    provider.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
