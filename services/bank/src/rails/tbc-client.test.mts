// The TBC adapter against the local simulator: wire format, money conversion, error
// classification and the production guard. No request leaves this machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./mock-tbc.mts";
import { createProvider, tbcMode } from "./provider-config.mts";
import { ProviderDeclined, ProviderUncertain } from "./provider.mts";
import { TbcClient, assertSafeBaseUrl, toMajor, toTetri } from "./tbc-client.mts";

const holdRequest = { paymentId: "pay_1", amountTetri: 9600, currency: "GEL" as const, fundingRef: MOCK_SAVED_CARD.recId };

test("money crosses the adapter as exact tetri", () => {
  assert.deepEqual([toMajor(9600), toMajor(10400), toMajor(1), toMajor(10), toMajor(0)], [96, 104, 0.01, 0.1, 0]);
  assert.deepEqual([toTetri(96), toTetri(0.1), toTetri(0.07), toTetri(1234.56)], [9600, 10, 7, 123456]);
  for (let tetri = 0; tetri <= 2_000_000; tetri += 7) assert.equal(toTetri(toMajor(tetri)), tetri);
  for (const bad of [9600.5, -1, Number.NaN]) assert.throws(() => toMajor(bad));
  for (const bad of [1.005, -1, "96", null, Number.POSITIVE_INFINITY]) assert.throws(() => toTetri(bad), ProviderUncertain);
});

test("only documented endpoints and fields go over the wire", async t => {
  const { sim, provider } = await startMockTbc();
  t.after(() => sim.close());
  const held = await provider.hold(holdRequest);
  assert.deepEqual([held.status, held.amountTetri, held.preAuth, held.merchantReference], ["held", 9600, true, undefined]);
  const details = await provider.details(held.providerPaymentId);
  assert.deepEqual([details!.status, details!.merchantReference, details!.currency, details!.cardMask],
    ["held", "pay_1", "GEL", MOCK_SAVED_CARD.cardMask]);
  await provider.capture(held.providerPaymentId, 9000);
  await provider.cancel(held.providerPaymentId, 4000);
  const after = (await provider.details(held.providerPaymentId))!;
  assert.deepEqual([after.status, after.amountTetri, after.confirmedTetri, after.returnedTetri], ["partially_returned", 9600, 9000, 4000]);
  assert.equal(await provider.details("simunknown"), undefined);

  const id = held.providerPaymentId;
  assert.deepEqual(sim.requests.map(request => `${request.method} ${request.path}`), [
    "POST /v1/tpay/access-token",
    "POST /v1/tpay/payments/execution",
    `GET /v1/tpay/payments/${id}`,
    `POST /v1/tpay/payments/${id}/completion`,
    `POST /v1/tpay/payments/${id}/cancel`,
    `GET /v1/tpay/payments/${id}`,
    "GET /v1/tpay/payments/simunknown",
  ]);
  // One token for the whole session, requested as a form, as TBC documents.
  assert.deepEqual(sim.requests[0]!.body, { fields: ["client_id", "client_secret"], contentType: "application/x-www-form-urlencoded" });
  assert.deepEqual(sim.requests[1]!.body, {
    money: { amount: 96, currency: "GEL" }, recId: "[recId]", preAuth: true, initiator: "merchant",
    merchantPaymentId: "pay_1", extra2: "pay_1",
  });
  assert.deepEqual(sim.requests[3]!.body, { amount: 90 });
  assert.deepEqual(sim.requests[4]!.body, { amount: 40 });
  assert.deepEqual(sim.stats, { token: 1, execution: 1, completion: 1, cancel: 1, details: 3, callbacks: 0 });
});

test("the provider's answers are sorted into 'refused' and 'uncertain'", async t => {
  const { sim, provider } = await startMockTbc({ timeoutMs: 150 });
  t.after(() => sim.close());

  sim.next("decline_400");
  await assert.rejects(provider.hold(holdRequest), (error: unknown) =>
    error instanceof ProviderDeclined && error.code === "decline_not_sufficient_funds");
  sim.next("decline");                      // answered 200 with status Failed: the caller reads the record
  assert.equal((await provider.hold(holdRequest)).status, "failed");

  for (const [outcome, reason] of [["error_500", "http_500"], ["drop", "network"], ["drop_request", "network"], ["timeout", "timeout"]] as const) {
    sim.next(outcome);
    await assert.rejects(provider.hold(holdRequest), (error: unknown) =>
      error instanceof ProviderUncertain && error.reason === reason, outcome);
  }
  const held = await provider.hold(holdRequest);
  sim.next("decline", "completion");
  await assert.rejects(provider.capture(held.providerPaymentId, 9600), ProviderDeclined);
  sim.next("error_500", "details");
  await assert.rejects(provider.details(held.providerPaymentId), ProviderUncertain);
  // A payment id that would not fit TBC's extra2 is refused before anything is sent.
  await assert.rejects(provider.hold({ ...holdRequest, paymentId: "p".repeat(53) }), ProviderDeclined);
});

test("wrong credentials: nothing is submitted and the secret is not in the error", async t => {
  const { sim, url } = await startMockTbc();
  t.after(() => sim.close());
  const client = new TbcClient({ mode: "mock", baseUrl: url, ...MOCK_CREDENTIALS, clientSecret: "wrong-secret-value" });
  const error = await client.hold(holdRequest).then(() => undefined, (e: unknown) => e);
  assert.ok(error instanceof ProviderDeclined);
  assert.equal(error.code, "not_submitted:no_access_token");
  assert.ok(!JSON.stringify([error.message, error.stack]).includes("wrong-secret-value"));
  assert.equal(sim.stats.execution, 0);
});

test("production is refused, mock stays local, sandbox needs https and explicit settings", () => {
  const credentials = { apiKey: "k", clientId: "c", clientSecret: "s" };
  assert.throws(() => new TbcClient({ mode: "sandbox", baseUrl: "https://api.tbcbank.ge", ...credentials }), /production/);
  assert.throws(() => new TbcClient({ mode: "mock", baseUrl: "https://API.TBCBANK.GE/v1", ...credentials }), /production/);
  assert.throws(() => new TbcClient({ mode: "mock", baseUrl: "https://sandbox.example.test", ...credentials }), /local simulator/);
  assert.throws(() => new TbcClient({ mode: "sandbox", baseUrl: "http://sandbox.example.test", ...credentials }), /https/);
  assert.throws(() => assertSafeBaseUrl("sandbox", "not a url"));
  assert.equal(new TbcClient({ mode: "sandbox", baseUrl: "https://sandbox.example.test", ...credentials }).info.label, "TBC");

  assert.equal(tbcMode({}), "mock");
  assert.equal(tbcMode({ TBC_MODE: "" }), "mock");
  assert.throws(() => tbcMode({ TBC_MODE: "live" }), /mock.*sandbox/);
  assert.deepEqual(createProvider({}).info, { mode: "mock", label: "simulator", lookupByMerchantReference: true });
  assert.throws(() => createProvider({ TBC_MODE: "sandbox" }), /TBC_BASE_URL, TBC_API_KEY, TBC_CLIENT_ID, TBC_CLIENT_SECRET/);
  assert.throws(() => createProvider({
    TBC_MODE: "sandbox", TBC_BASE_URL: "https://api.tbcbank.ge", TBC_API_KEY: "k", TBC_CLIENT_ID: "c", TBC_CLIENT_SECRET: "s",
  }), /production/);
});
