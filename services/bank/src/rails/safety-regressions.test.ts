import assert from "node:assert/strict";
import { test } from "node:test";
import { holdCommand, followUp, setup } from "./legacy/test-support";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./simulator";
import { TbcClient } from "./tbc-client";

// MOCK: local fault injection only; no bank credentials or external network.
test("unrecognised HTTP 400 remains unknown, without a declined authority event", async t => {
  const k = await setup(t);
  const original = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    String(input) === k.url + "/v1/tpay/payments/execution"
      ? new Response(JSON.stringify({ resultCode: "future_provider_code" }), { status: 400 })
      : original(input, init));
  const command = holdCommand();
  k.authority.allow(command);
  const result = await k.engine.apply(command);
  assert.equal(result.operationStatus, "unknown");
  assert.equal(k.authority.statuses(command.operationId).includes("declined"), false);
  assert.equal(k.db.prepare("SELECT claimed FROM ta_grants WHERE payment=?").get(command.paymentId)?.claimed, 1);
});

for (const fault of ["processing", "wrong_currency"] as const) {
  test(`review cannot release an unknown hold on ${fault} evidence`, async t => {
    const k = await setup(t);
    const command = holdCommand();
    k.authority.allow(command);
    k.sim.next("drop");
    assert.equal((await k.engine.apply(command)).operationStatus, "unknown");
    const lookup = k.provider.findByMerchantReference!.bind(k.provider);
    k.provider.findByMerchantReference = async id => {
      const evidence = (await lookup(id))!;
      return fault === "processing" ? { ...evidence, status: "processing" } : { ...evidence, currency: "USD" };
    };
    await assert.rejects(k.engine.resolveByReview(command.operationId, { outcome: "declined", reviewer: "analyst_1" }),
      /UNRESOLVED_OPERATION/);
    assert.equal(k.engine.getPayment(command.paymentId)?.state, "unknown");
    assert.equal(k.authority.statuses(command.operationId).includes("declined"), false);
  });
}

test("reviewer cannot bind a foreign equal-value hold without a saved id or exact reference", async t => {
  const k = await setup(t, { provider: baseUrl => new TbcClient({ mode: "mock", baseUrl, ...MOCK_CREDENTIALS }) });
  const command = holdCommand();
  k.authority.allow(command);
  k.sim.next("drop_request");
  assert.equal((await k.engine.apply(command)).operationStatus, "unknown");
  const foreign = await k.provider.hold({ paymentId: "pay_foreign", amountTetri: 9600, currency: "GEL", fundingRef: MOCK_SAVED_CARD.recId });
  const details = k.provider.details.bind(k.provider);
  k.provider.details = async id => ({ ...(await details(id))!, merchantReference: undefined });
  const result = await k.engine.reconcile(command.operationId, { providerPaymentId: foreign.providerPaymentId, reviewer: "analyst_1" });
  assert.equal(result.operationStatus, "unknown");
  assert.equal(k.engine.getPayment(command.paymentId)?.provider.payment_ref, null);
});

test("release with a wrong returned amount stays unknown and keeps the held funds", async t => {
  const k = await setup(t);
  const command = holdCommand();
  k.authority.allow(command);
  assert.equal((await k.engine.apply(command)).operationStatus, "accepted");
  const details = k.provider.details.bind(k.provider);
  k.provider.details = async id => ({ ...(await details(id))!, returnedTetri: 9500 });
  const release = followUp(command, "release", "release_1");
  assert.equal((await k.engine.apply(release)).operationStatus, "unknown");
  assert.equal(k.engine.getPayment(command.paymentId)?.held_tetri, 9600);
  assert.equal(k.authority.statuses(release.operationId).includes("accepted"), false);
});

for (const endpoint of ["execution", "completion", "cancel"] as const) {
  test(`simulator ${endpoint} accepts 1.23 but rejects 1.231 without rounding`, async t => {
    const k = await startMockTbc();
    t.after(() => k.close());
    const tokenResponse = await fetch(k.url + "/v1/tpay/access-token", {
      method: "POST", headers: { apikey: MOCK_CREDENTIALS.apiKey },
      body: new URLSearchParams({ client_id: MOCK_CREDENTIALS.clientId, client_secret: MOCK_CREDENTIALS.clientSecret }),
    });
    const { access_token } = await tokenResponse.json() as { access_token: string };
    const headers = { apikey: MOCK_CREDENTIALS.apiKey, authorization: `Bearer ${access_token}`, "content-type": "application/json" };
    async function post(amount: number, id: string) {
      const path = endpoint === "execution" ? "/execution" : `/${id}/${endpoint}`;
      const body = endpoint === "execution"
        ? { money: { amount, currency: "GEL" }, recId: MOCK_SAVED_CARD.recId, preAuth: true, merchantPaymentId: id, extra2: id }
        : { amount };
      return fetch(k.url + "/v1/tpay/payments" + path, { method: "POST", headers, body: JSON.stringify(body) });
    }
    const seed = async (id: string) => endpoint === "execution" ? id : (await k.provider.hold({
      paymentId: id, amountTetri: 123, currency: "GEL", fundingRef: MOCK_SAVED_CARD.recId,
    })).providerPaymentId;
    const goodId = await seed("pay_valid");
    assert.equal((await post(1.23, goodId)).status, 200);
    const badId = await seed("pay_fractional");
    assert.equal((await post(1.231, badId)).status, 400);
    if (endpoint === "execution") assert.equal(k.sim.findByMerchantPaymentId(badId), undefined);
    else assert.equal((await k.provider.details(badId))?.status, "held");
  });
}

// Positive controls: tightening evidence must not prevent a proven outcome.
test("matching terminal failed evidence can resolve a hold as declined", async t => {
  const k = await setup(t);
  const command = holdCommand();
  k.authority.allow(command);
  k.sim.next("drop");
  await k.engine.apply(command);
  const lookup = k.provider.findByMerchantReference!.bind(k.provider);
  k.provider.findByMerchantReference = async id => ({ ...(await lookup(id))!, status: "failed" });
  assert.equal((await k.engine.resolveByReview(command.operationId, { outcome: "declined", reviewer: "analyst_1" })).operationStatus, "declined");
});

test("review with no available exact provider reference remains unresolved", async t => {
  const k = await setup(t, { provider: baseUrl => new TbcClient({ mode: "mock", baseUrl, ...MOCK_CREDENTIALS }) });
  const command = holdCommand();
  k.authority.allow(command);
  k.sim.next("drop");
  await k.engine.apply(command);
  await assert.rejects(k.engine.resolveByReview(command.operationId, { outcome: "declined", reviewer: "analyst_1" }), /UNRESOLVED_OPERATION/);
  assert.equal(k.engine.getPayment(command.paymentId)?.state, "unknown");
});

test("exact reference reconciles a lost hold and saved payId permits a correctly sized release", async t => {
  const k = await setup(t);
  const command = holdCommand();
  k.authority.allow(command);
  k.sim.next("drop");
  await k.engine.apply(command);
  assert.equal((await k.engine.reconcile(command.operationId)).operationStatus, "accepted");
  const details = k.provider.details.bind(k.provider);
  k.provider.details = async id => ({ ...(await details(id))!, merchantReference: undefined });
  const release = followUp(command, "release", "release_exact");
  const result = await k.engine.apply(release);
  assert.equal(result.operationStatus, "accepted");
  assert.equal(result.heldTetri, 0);
  assert.equal(result.state, "released");
  assert.equal(k.sim.stats.execution, 1);
  assert.equal(k.sim.stats.cancel, 1);
});
