// Lost responses, restarts, callbacks and reconciliation. Provider: the local simulator over
// HTTP. Databases: the bank's openDb, in memory, or a temporary file where a restart or a second
// connection is tested.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../db";
import { handleTbcCallback, reconcileByAnalyst } from "./http-handlers";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./tbc-simulator";
import { PaymentEngine, storeOf } from "./payment-engine";
import type { Provider, ProviderPayment } from "./provider";
import { TbcClient } from "./tbc-client";
import { TestAuthority, followUp, holdCommand, setup } from "./test-support";

// What TBC documents: details by its own payment id only, no lookup by ours.
const tbcLike = (url: string): Provider => new TbcClient({ mode: "mock", baseUrl: url, ...MOCK_CREDENTIALS });

// A file database, for the tests that close and reopen it or open it twice.
const open = (file: string) => {
  const connection = openDb(file);
  return { store: storeOf(connection), close: () => connection.close() };
};

test("lost hold response: unknown, reservation kept, nothing resubmitted, then reconciled", async t => {
  const { engine, sim, authority } = await setup(t);
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop");                                   // the hold happens at the provider; its response is lost

  const lost = await engine.apply(hold);
  assert.deepEqual([lost.operationStatus, lost.state, lost.detail], ["unknown", "unknown", "network"]);
  // The core was told "unknown", never "declined": it keeps the reservation.
  assert.deepEqual(authority.statuses(hold.operationId), ["unknown"]);

  const view = engine.getPayment(hold.paymentId)!;
  assert.deepEqual([view.state, view.held_tetri, view.unresolved_operation?.operation_id, view.unresolved_operation?.status],
    ["unknown", 0, hold.operationId, "unknown"]);

  // Nothing can create a second charge while it is in doubt.
  assert.deepEqual([(await engine.apply(hold)).operationStatus, (await engine.apply(hold)).replayed], ["unknown", true]);
  await assert.rejects(engine.apply({ ...hold, operationId: "hold_retry" }), { code: "CART_ALREADY_USED" });
  await assert.rejects(engine.apply(followUp(hold, "capture", "capture_1")), { code: "UNRESOLVED_OPERATION" });
  assert.equal(sim.stats.execution, 1);

  const reconciled = await engine.reconcile(hold.operationId);
  assert.deepEqual([reconciled.operationStatus, reconciled.state, reconciled.heldTetri], ["accepted", "held", 9600]);
  assert.deepEqual(authority.statuses(hold.operationId), ["unknown", "accepted"]);
  assert.equal((await engine.reconcile(hold.operationId)).state, "held");
  assert.equal((await engine.apply(hold)).state, "held");
  assert.equal(sim.stats.execution, 1);
  assert.equal(engine.getPayment(hold.paymentId)!.unresolved_operation, null);
});

test("a hold that timed out, failed with a server error or could not be verified is unknown, not declined", async t => {
  const { engine, sim, authority } = await setup(t, { timeoutMs: 150 });

  const slow = holdCommand("slow");
  authority.allow(slow);
  sim.next("timeout");
  assert.deepEqual([(await engine.apply(slow)).state, engine.getOperation(slow.operationId)!.detail], ["unknown", "timeout"]);
  assert.equal((await engine.reconcile(slow.operationId)).state, "held");

  // The provider failed before doing anything. We cannot tell that from the outside.
  const failed = holdCommand("failed");
  authority.allow(failed);
  sim.next("error_500");
  assert.deepEqual([(await engine.apply(failed)).state, engine.getOperation(failed.operationId)!.detail], ["unknown", "http_500"]);
  const still = await engine.reconcile(failed.operationId);
  assert.deepEqual([still.state, still.detail], ["unknown", "no_provider_record"]);
  assert.deepEqual(authority.statuses(failed.operationId), ["unknown"]);

  // The hold was answered, but its record could not be fetched to verify it.
  const unverified = holdCommand("unverified");
  authority.allow(unverified);
  sim.next("error_500", "details");
  const pending = await engine.apply(unverified);
  assert.deepEqual([pending.state, pending.detail], ["unknown", "verification_unavailable"]);
  assert.ok(pending.providerPaymentRef);                      // the provider id was kept
  assert.equal((await engine.reconcile(unverified.operationId)).state, "held");
  assert.equal(sim.stats.execution, 2);
});

test("with no lookup by our id (as at TBC) a lost hold stays unknown until a matching callback", async t => {
  const { engine, sim, authority } = await setup(t, { provider: tbcLike });
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop");
  assert.equal((await engine.apply(hold)).state, "unknown");

  // The provider id is unknown to us and TBC offers no other way to find the payment.
  const stuck = await engine.reconcile(hold.operationId);
  assert.deepEqual([stuck.state, stuck.detail], ["unknown", "no_provider_record"]);
  assert.deepEqual((await engine.reconcileAll()).map(result => result.state), ["unknown"]);

  // A callback for a payment that does not exist changes nothing.
  assert.deepEqual(await engine.notify("simdoesnotexist"), { matched: false, applied: false, paymentId: null });
  assert.deepEqual(await engine.notify({ PaymentId: "x" }), { matched: false, applied: false, paymentId: null });
  assert.deepEqual(await engine.notify("../admin/stats"), { matched: false, applied: false, paymentId: null });

  // TBC's callback carries its payment id. The engine fetches that record and matches it.
  const payId = String(sim.findByMerchantPaymentId(hold.paymentId)!.payId);
  assert.deepEqual(await engine.notify(payId), { matched: true, applied: true, paymentId: hold.paymentId });
  const view = engine.getPayment(hold.paymentId)!;
  assert.deepEqual([view.state, view.held_tetri, view.provider.payment_ref], ["held", 9600, payId]);

  // The same notification again, and a third time, changes nothing.
  const events = engine.eventsSince(0).length;
  assert.deepEqual(await engine.notify(payId), { matched: true, applied: false, paymentId: hold.paymentId });
  await handleTbcCallback(engine, { PaymentId: payId });
  assert.equal(engine.eventsSince(0).length, events);
  assert.deepEqual(authority.statuses(hold.operationId), ["unknown", "accepted"]);
  assert.equal(sim.stats.execution, 1);
});

test("a provider record that does not match our payment is never applied", async t => {
  const { engine, sim, authority, provider } = await setup(t, { provider: tbcLike });
  const real = provider.details.bind(provider);
  const pretend = (change: Partial<ProviderPayment>) => {
    provider.details = async id => ({ ...(await real(id))!, ...change });
  };
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop");
  await engine.apply(hold);
  const payId = String(sim.findByMerchantPaymentId(hold.paymentId)!.payId);

  pretend({ amountTetri: 9601 });
  assert.deepEqual(await engine.notify(payId), { matched: true, applied: false, paymentId: hold.paymentId });
  pretend({ currency: "USD" });
  assert.equal((await engine.notify(payId)).applied, false);
  pretend({ merchantReference: "pay_someone_else" });
  assert.equal((await engine.notify(payId)).matched, false);
  pretend({ preAuth: false });                         // a plain charge is not the hold we asked for
  assert.equal((await engine.notify(payId)).applied, false);
  pretend({ status: "processing" });
  assert.equal((await engine.notify(payId)).applied, false);
  assert.equal(engine.getPayment(hold.paymentId)!.state, "unknown");

  // An analyst who supplies the provider id gets the same checks.
  pretend({ amountTetri: 9601 });
  assert.equal((await reconcileByAnalyst(engine, hold.paymentId, { outcome: "held", tbc_pay_id: payId }, "analyst_1")).state, "unknown");
  pretend({ merchantReference: "pay_someone_else" });
  assert.equal((await reconcileByAnalyst(engine, hold.paymentId, { outcome: "held", tbc_pay_id: payId }, "analyst_1")).state, "unknown");

  provider.details = real;
  const resolved = await reconcileByAnalyst(engine, hold.paymentId, { outcome: "held", tbc_pay_id: payId }, "analyst_1");
  assert.deepEqual([resolved.state, resolved.detail], ["held", "reviewed_by:analyst_1"]);
  await assert.rejects(reconcileByAnalyst(engine, hold.paymentId, { outcome: "declined" }, "analyst_1"), { code: "OPERATION_RESOLVED" });
});

test("if the provider does not echo our reference, only a named analyst can match the payment", async t => {
  const { engine, sim, authority } = await setup(t, { provider: tbcLike, sim: { echoExtra2: false } });
  const hold = holdCommand();
  authority.allow(hold);

  // Even a hold whose response arrived cannot be verified without the echo.
  const unverifiable = await engine.apply(hold);
  assert.deepEqual([unverifiable.state, unverifiable.detail], ["unknown", "reference_mismatch"]);
  const payId = unverifiable.providerPaymentRef!;
  assert.equal((await engine.notify(payId)).applied, false);
  assert.equal((await engine.reconcile(hold.operationId)).state, "unknown");

  const reviewed = await engine.reconcile(hold.operationId, { providerPaymentId: payId, reviewer: "analyst_1" });
  assert.deepEqual([reviewed.state, reviewed.detail], ["held", "reviewed_by:analyst_1"]);
  assert.equal(engine.eventsSince(0, hold.paymentId).at(-1)!.data.source, "analyst_review");
  assert.equal(sim.stats.execution, 1);
});

test("a request the provider never saw stays unknown until an analyst closes it; evidence outranks the analyst", async t => {
  const { engine, sim, authority } = await setup(t);
  const never = holdCommand("never");
  authority.allow(never);
  sim.next("drop_request");
  assert.equal((await engine.apply(never)).state, "unknown");
  assert.equal(sim.stats.execution, 0);
  assert.equal((await engine.reconcile(never.operationId)).state, "unknown");     // absence is not proof
  await assert.rejects(engine.resolveByReview(never.operationId, { outcome: "declined", reviewer: "" }), { code: "INVALID_COMMAND" });

  const closed = await reconcileByAnalyst(engine, never.paymentId, { outcome: "declined" }, "analyst_1");
  assert.deepEqual([closed.state, closed.operationStatus, closed.detail], ["declined", "declined", "reviewed_by:analyst_1"]);
  assert.deepEqual(authority.statuses(never.operationId), ["unknown", "declined"]);
  assert.equal(sim.stats.execution, 0);

  // Here the hold exists at the provider. "Declined" from the analyst does not release it.
  const exists = holdCommand("exists");
  authority.allow(exists);
  sim.next("drop");
  await engine.apply(exists);
  const kept = await engine.resolveByReview(exists.operationId, { outcome: "declined", reviewer: "analyst_1" });
  assert.deepEqual([kept.state, kept.operationStatus], ["held", "accepted"]);
});

test("lost refund response: the payment is blocked until matching evidence, and refunded exactly once", async t => {
  const { engine, sim, authority, provider } = await setup(t);
  const hold = holdCommand();
  authority.allow(hold);
  await engine.apply(hold);
  await engine.apply(followUp(hold, "capture", "capture_1"));
  authority.allowRefund(hold.paymentId, 4000);
  authority.allowRefund(hold.paymentId, 4000);
  const refund = followUp(hold, "refund", "refund_1", 4000);

  sim.next("drop", "cancel");
  const lost = await engine.apply(refund);
  // The purchase is still confirmed as captured; only the refund is in doubt.
  assert.deepEqual([lost.operationStatus, lost.state, lost.refundedTetri], ["unknown", "captured", 0]);
  assert.equal(engine.getPayment(hold.paymentId)!.unresolved_operation!.action, "refund");
  await assert.rejects(engine.apply(followUp(hold, "refund", "refund_2", 4000)), { code: "UNRESOLVED_OPERATION" });
  assert.equal((await engine.apply(refund)).replayed, true);
  assert.equal(sim.stats.cancel, 1);

  // Evidence for a different amount resolves nothing.
  const real = provider.details.bind(provider);
  provider.details = async id => ({ ...(await real(id))!, returnedTetri: 3000 });
  assert.deepEqual([(await engine.reconcile(refund.operationId)).operationStatus, engine.getOperation(refund.operationId)!.detail],
    ["unknown", "amount_mismatch"]);
  provider.details = real;

  const done = await engine.reconcile(refund.operationId);
  assert.deepEqual([done.operationStatus, done.state, done.refundedTetri], ["accepted", "refunded", 4000]);
  assert.equal((await engine.reconcile(refund.operationId)).refundedTetri, 4000);
  assert.equal((await engine.apply(refund)).refundedTetri, 4000);
  assert.equal(sim.stats.cancel, 1);
  assert.deepEqual(authority.statuses(refund.operationId), ["unknown", "accepted"]);

  // A refund request that never arrived: the provider shows nothing applied, so it stays open.
  sim.advanceDay();
  sim.next("drop_request", "cancel");
  const second = followUp(hold, "refund", "refund_2", 4000);
  assert.equal((await engine.apply(second)).operationStatus, "unknown");
  assert.deepEqual([(await engine.reconcile(second.operationId)).operationStatus, engine.getOperation(second.operationId)!.detail],
    ["unknown", "not_applied"]);
  assert.equal(engine.getPayment(hold.paymentId)!.refunded_tetri, 4000);
  const closed = await engine.resolveByReview(second.operationId, { outcome: "declined", reviewer: "analyst_1" });
  assert.deepEqual([closed.operationStatus, closed.state, closed.refundedTetri], ["declined", "refunded", 4000]);
});

test("lost capture response is reconciled from the provider's record, without a second completion", async t => {
  const { engine, sim, authority } = await setup(t);
  const hold = holdCommand();
  authority.allow(hold);
  await engine.apply(hold);
  sim.next("drop", "completion");
  const capture = followUp(hold, "capture", "capture_1", 9000);
  const lost = await engine.apply(capture);
  assert.deepEqual([lost.operationStatus, lost.state, lost.capturedTetri], ["unknown", "held", 0]);
  const done = await engine.reconcile(capture.operationId);
  assert.deepEqual([done.operationStatus, done.state, done.capturedTetri], ["accepted", "captured", 9000]);
  assert.equal(sim.stats.completion, 1);
});

test("late and repeated notifications cannot move a payment backwards or repeat a refund", async t => {
  const { engine, sim, authority, provider } = await setup(t);
  const hold = holdCommand();
  authority.allow(hold);
  await engine.apply(hold);
  await engine.apply(followUp(hold, "capture", "capture_1"));
  const payId = engine.getPayment(hold.paymentId)!.provider.payment_ref!;

  // A late notification backed by an out-of-date record ("still on hold").
  const real = provider.details.bind(provider);
  provider.details = async id => ({ ...(await real(id))!, status: "held", confirmedTetri: 0 });
  assert.deepEqual(await engine.notify(payId), { matched: true, applied: false, paymentId: hold.paymentId });
  provider.details = real;
  assert.equal(engine.getPayment(hold.paymentId)!.state, "captured");
  assert.equal(engine.eventsSince(0, hold.paymentId).at(-1)!.data.note, "provider_record_differs");

  // The provider sends the refund's callback twice, while our own call is still in flight.
  const notified: Promise<unknown>[] = [];
  sim.onCallback(id => notified.push(engine.notify(id)));
  authority.allowRefund(hold.paymentId, 9600);
  sim.next("duplicate_callback", "cancel");
  const refund = await engine.apply(followUp(hold, "refund", "refund_1"));
  await new Promise(resolve => setImmediate(resolve));
  await Promise.all(notified);
  await engine.notify(payId);
  await engine.notify(payId);

  assert.deepEqual([refund.state, refund.refundedTetri], ["refunded", 9600]);
  const view = engine.getPayment(hold.paymentId)!;
  assert.deepEqual([view.state, view.refunded_tetri, view.refundable_tetri], ["refunded", 9600, 0]);
  assert.deepEqual(authority.statuses("refund_1"), ["accepted"]);
  assert.equal(sim.stats.cancel, 1);
  assert.ok(sim.stats.callbacks >= 2);
});

test("restart: a lost hold survives, nothing is resubmitted, reconciliation resolves it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qedi-rails-"));
  const file = join(dir, "bank.db");
  const mock = await startMockTbc();
  let db = open(file);
  try {
    const hold = holdCommand();
    const before = new TestAuthority(db.store);
    before.allow(hold);
    mock.sim.next("drop");
    assert.equal((await new PaymentEngine(db.store, mock.provider, before).apply(hold)).state, "unknown");
    db.close();

    db = open(file);
    const authority = new TestAuthority(db.store);
    const restarted = new PaymentEngine(db.store, mock.provider, authority);
    assert.deepEqual(restarted.recover().map(op => [op.operation_id, op.status]), [[hold.operationId, "unknown"]]);
    assert.deepEqual([(await restarted.apply(hold)).state, (await restarted.apply(hold)).replayed], ["unknown", true]);
    assert.equal(mock.sim.stats.execution, 1);
    assert.deepEqual((await restarted.reconcileAll()).map(result => result.state), ["held"]);
    assert.equal(mock.sim.stats.execution, 1);
    assert.deepEqual(restarted.listUnresolved(), []);
  } finally {
    db.close();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("crash after dispatch: the operation left 'submitting' becomes unknown on restart and is never sent again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qedi-rails-"));
  const file = join(dir, "bank.db");
  const mock = await startMockTbc();
  let db = open(file);
  try {
    const hold = holdCommand();
    const before = new TestAuthority(db.store);
    before.allow(hold);
    // The process "dies" after the provider received the hold and before the answer was stored.
    const dying: Provider = {
      info: mock.provider.info,
      hold: async request => { await mock.provider.hold(request); return new Promise<never>(() => {}); },
      capture: (id, amount) => mock.provider.capture(id, amount),
      cancel: (id, amount) => mock.provider.cancel(id, amount),
      details: id => mock.provider.details(id),
    };
    void new PaymentEngine(db.store, dying, before).apply(hold);
    while (mock.sim.stats.execution === 0) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(db.store.prepare("SELECT status FROM rail_operations WHERE id=?").get(hold.operationId)!.status, "submitting");
    db.close();

    db = open(file);
    const authority = new TestAuthority(db.store);
    const restarted = new PaymentEngine(db.store, mock.provider, authority);
    // Before recovery has run, a repeat still does not submit.
    assert.deepEqual([(await restarted.apply(hold)).operationStatus, (await restarted.apply(hold)).detail], ["unknown", "in_flight"]);
    assert.deepEqual(restarted.recover().map(op => [op.status, op.detail]), [["unknown", "crash_recovery"]]);
    assert.equal(restarted.getPayment(hold.paymentId)!.state, "unknown");
    assert.deepEqual(authority.statuses(hold.operationId), ["unknown"]);
    assert.deepEqual((await restarted.reconcileAll()).map(result => [result.state, result.heldTetri]), [["held", 9600]]);
    assert.equal(mock.sim.stats.execution, 1);
  } finally {
    db.close();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("two connections racing for one authorized cart produce one submission", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qedi-rails-"));
  const file = join(dir, "bank.db");
  const mock = await startMockTbc();
  const a = open(file), b = open(file);
  try {
    const hold = holdCommand();
    const authorityA = new TestAuthority(a.store), authorityB = new TestAuthority(b.store);
    authorityA.allow(hold);
    const engineA = new PaymentEngine(a.store, mock.provider, authorityA), engineB = new PaymentEngine(b.store, mock.provider, authorityB);
    const results = await Promise.allSettled([engineA.apply(hold), engineB.apply({ ...hold, operationId: "hold_other_process" })]);
    assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
    assert.equal((results[1] as PromiseRejectedResult).reason.code, "CART_ALREADY_USED");
    // The same operation id from the other connection sees the stored operation, not a new one.
    assert.equal((await engineB.apply(hold)).state, "held");
    assert.equal(mock.sim.stats.execution, 1);
  } finally {
    a.close();
    b.close();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the simulator's HTTP callback reaches the bank's route and is verified before it counts", async t => {
  // A stand-in for the bank service's POST /tbc/callback route, which owner B mounts.
  let engineRef: PaymentEngine | undefined;
  const bank = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
      void handleTbcCallback(engineRef!, body).then(reply => { res.writeHead(reply.status); res.end(JSON.stringify(reply.body)); });
    });
  });
  await new Promise<void>(resolve => bank.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => new Promise<void>(resolve => { bank.closeAllConnections(); bank.close(() => resolve()); }));
  const callbackUrl = `http://127.0.0.1:${(bank.address() as AddressInfo).port}/tbc/callback`;

  const { engine, sim, authority } = await setup(t, { provider: tbcLike, sim: { callbackUrl } });
  engineRef = engine;
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop");
  assert.equal((await engine.apply(hold)).state, "unknown");
  await sim.sendCallback(String(sim.findByMerchantPaymentId(hold.paymentId)!.payId));
  assert.equal(engine.getPayment(hold.paymentId)!.state, "held");

  // Junk posted to the route gets its 200 and changes nothing.
  for (const junk of [null, {}, { PaymentId: 7 }, { PaymentId: "nope" }, "text"])
    assert.deepEqual(await handleTbcCallback(engine, junk), { status: 200, body: { ok: true } });
  assert.equal(engine.getPayment(hold.paymentId)!.state, "held");
});

test("an analyst cannot close an operation as 'did not happen' while the provider's record is still open", async t => {
  const { engine, sim, authority, provider } = await setup(t);
  const declined = { outcome: "declined", reviewer: "analyst_1" } as const;

  // A hold whose answer was lost. The provider has a record under our payment id.
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop");
  assert.equal((await engine.apply(hold)).state, "unknown");
  const lookup = provider.findByMerchantReference!.bind(provider);
  const open: Partial<ProviderPayment>[] = [
    { status: "processing" }, { status: "created" },    // still being decided at the provider
    { amountTetri: 9601 }, { currency: "USD" },         // a record under our id that is not what we sent
    { status: "succeeded", preAuth: false },            // charged outright
  ];
  for (const change of open) {
    provider.findByMerchantReference = async id => ({ ...(await lookup(id))!, ...change });
    await assert.rejects(engine.resolveByReview(hold.operationId, declined), { code: "EVIDENCE_OPEN" }, JSON.stringify(change));
    await assert.rejects(reconcileByAnalyst(engine, hold.paymentId, { outcome: "declined" }, "analyst_1"), { code: "EVIDENCE_OPEN" });
  }
  // Nothing was released: the payment is still in doubt and the core was never told "declined".
  assert.equal(engine.getPayment(hold.paymentId)!.state, "unknown");
  assert.deepEqual(authority.statuses(hold.operationId), ["unknown"]);
  provider.findByMerchantReference = lookup;
  assert.equal((await engine.reconcile(hold.operationId)).state, "held");

  // A refund whose cancel is still being processed at the provider.
  await engine.apply(followUp(hold, "capture", "capture_1"));
  authority.allowRefund(hold.paymentId, 4000);
  sim.next("drop_request", "cancel");
  const refund = followUp(hold, "refund", "refund_1", 4000);
  assert.equal((await engine.apply(refund)).operationStatus, "unknown");
  const real = provider.details.bind(provider);
  provider.details = async id => ({ ...(await real(id))!, status: "cancel_processing" });
  await assert.rejects(engine.resolveByReview(refund.operationId, declined), { code: "EVIDENCE_OPEN" });
  assert.deepEqual(authority.statuses(refund.operationId), ["unknown"]);
  // Once the record is final and shows nothing was returned, the analyst can close it.
  provider.details = real;
  assert.equal((await engine.resolveByReview(refund.operationId, declined)).operationStatus, "declined");
});

test("an analyst cannot bind a provider payment that carries no reference of ours unless its id came from our own hold", async t => {
  const { engine, sim, authority, provider } = await setup(t, { provider: tbcLike, sim: { echoExtra2: false } });
  const hold = holdCommand();
  authority.allow(hold);
  sim.next("drop_request");                           // our hold never reached the provider
  assert.equal((await engine.apply(hold)).state, "unknown");

  // Another hold of the same amount exists there. Its record names nobody.
  const other = await provider.hold({ paymentId: "pay_other", amountTetri: 9600, currency: "GEL", fundingRef: MOCK_SAVED_CARD.recId });
  const bound = await engine.reconcile(hold.operationId, { providerPaymentId: other.providerPaymentId, reviewer: "analyst_1" });
  assert.deepEqual([bound.state, bound.detail, bound.providerPaymentRef], ["unknown", "reference_mismatch", null]);
  const viaRoute = await reconcileByAnalyst(engine, hold.paymentId, { outcome: "held", tbc_pay_id: other.providerPaymentId }, "analyst_1");
  assert.equal(viaRoute.state, "unknown");
  assert.equal(engine.getPayment(hold.paymentId)!.provider.payment_ref, null);
  assert.deepEqual(authority.statuses(hold.operationId), ["unknown"]);
});

test("a release counts only when the provider returned the whole hold", async t => {
  const { engine, sim, authority, provider } = await setup(t);
  const hold = holdCommand();
  authority.allow(hold);
  await engine.apply(hold);

  const real = provider.details.bind(provider);
  provider.details = async id => {
    const record = (await real(id))!;
    return record.status === "returned" ? { ...record, returnedTetri: 9500 } : record;     // 1 GEL short
  };
  const release = followUp(hold, "release", "release_1");
  const doubt = await engine.apply(release);
  assert.deepEqual([doubt.operationStatus, doubt.state, doubt.heldTetri, doubt.detail], ["unknown", "held", 9600, "amount_mismatch"]);
  assert.deepEqual(authority.statuses(release.operationId), ["unknown"]);

  provider.details = real;
  const done = await engine.reconcile(release.operationId);
  assert.deepEqual([done.operationStatus, done.state, done.heldTetri], ["accepted", "released", 0]);
  assert.equal(sim.stats.cancel, 1);
});
