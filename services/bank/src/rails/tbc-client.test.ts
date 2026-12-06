// The TBC adapter against the local simulator: wire format, money conversion, error
// classification and the production guard. No request leaves this machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./tbc-simulator";
import { createProvider, tbcMode } from "./provider-config";
import { ProviderDeclined, ProviderUncertain } from "./provider";
import { TBC_DECLINE_CODES, TbcClient, assertSafeBaseUrl, toMajor, toTetri } from "./tbc-client";

const holdRequest = { paymentId: "pay_1", amountTetri: 9600, currency: "GEL" as const, fundingRef: MOCK_SAVED_CARD.recId };

test("the HTTP simulator can lose the hold answer with or without its automatic callback", async t => {
  for (const outcome of ["drop", "drop_no_callback"] as const) {
    const { sim, provider, url } = await startMockTbc({ autoCallback: true });
    t.after(() => sim.close());
    const callbackIds: string[] = [];
    sim.onCallback(id => { callbackIds.push(id); });
    const selected = await fetch(url + "/admin/next", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ outcome, on: "execution" }),
    });
    assert.equal(selected.status, 200, `simulator must accept ${outcome}`);
    await assert.rejects(provider.hold(holdRequest), ProviderUncertain);
    await new Promise<void>(resolve => setImmediate(resolve));
    const record = sim.findByMerchantPaymentId(holdRequest.paymentId)!;
    assert.equal(record.status, "WaitingConfirm");
    assert.equal(record.amount, 96);
    assert.deepEqual([sim.stats.execution, sim.stats.completion, sim.stats.callbacks],
      [1, 0, outcome === "drop" ? 1 : 0]);
    assert.deepEqual(callbackIds, outcome === "drop" ? [record.payId] : []);
    // The fault applies once; a later, distinct payment still gets its callback.
    const next = await provider.hold({ ...holdRequest, paymentId: "pay_next" });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(callbackIds.at(-1), next.providerPaymentId);
    assert.equal(sim.stats.callbacks, outcome === "drop" ? 2 : 1);
  }
});

test("the latest demo selection applies once and preserves endpoint-specific faults", async t => {
  const { sim, provider, url } = await startMockTbc();
  t.after(() => sim.close());
  async function select(outcome: string, on?: string) {
    const response = await fetch(url + "/admin/next", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ outcome, on }),
    });
    assert.equal(response.status, 200);
  }

  await select("error_500", "details");
  await select("drop_no_callback");
  await select("ok");
  const held = await provider.hold(holdRequest);
  assert.equal(held.status, "held");
  await assert.rejects(provider.details(held.providerPaymentId), ProviderUncertain);

  await select("ok");
  await select("drop_no_callback");
  await select("drop_no_callback");
  await assert.rejects(provider.hold({ ...holdRequest, paymentId: "pay_dropped" }), ProviderUncertain);
  assert.equal(sim.findByMerchantPaymentId("pay_dropped")?.status, "WaitingConfirm");
  const next = await provider.hold({ ...holdRequest, paymentId: "pay_normal" });
  assert.equal(next.status, "held");
});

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

test("only the decline codes TBC documents are a definite refusal; any other 400 is uncertain", async t => {
  const { sim, provider } = await startMockTbc();
  t.after(() => sim.close());

  // An undocumented code tells us nothing about whether money moved: never a decline.
  sim.next("unlisted_400");
  await assert.rejects(provider.hold(holdRequest), (error: unknown) =>
    error instanceof ProviderUncertain && error.reason === "unrecognised_result_code");
  const held = await provider.hold(holdRequest);
  sim.next("unlisted_400", "completion");
  await assert.rejects(provider.capture(held.providerPaymentId, 9600), ProviderUncertain);
  sim.next("unlisted_400", "cancel");
  await assert.rejects(provider.cancel(held.providerPaymentId, 9600), ProviderUncertain);

  assert.deepEqual([...TBC_DECLINE_CODES].sort(), [
    "decline_card_not_effective", "decline_expired_card", "decline_general", "decline_invalid_card_number",
    "decline_not_sufficient_funds", "decline_restricted_card", "decline_suspected_fraud",
  ]);
});

test("the simulator refuses amounts that are not whole tetri instead of rounding them", async t => {
  const { sim, url, provider } = await startMockTbc();
  t.after(() => sim.close());
  const token = await fetch(`${url}/v1/tpay/access-token`, {
    method: "POST", headers: { apikey: MOCK_CREDENTIALS.apiKey, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: MOCK_CREDENTIALS.clientId, client_secret: MOCK_CREDENTIALS.clientSecret }).toString(),
  }).then(response => response.json() as Promise<{ access_token: string }>);
  const post = (path: string, body: unknown) => fetch(`${url}/v1/tpay/payments/${path}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { apikey: MOCK_CREDENTIALS.apiKey, authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
  }).then(response => response.status);
  const execution = (amount: unknown, id: string) => post("execution", {
    money: { amount, currency: "GEL" }, recId: MOCK_SAVED_CARD.recId, preAuth: true, merchantPaymentId: id, extra2: id });

  for (const amount of [96.004, 96.005, 95.999, 0.001, "96", -96, 0])
    assert.equal(await execution(amount, "pay_fraction"), 400, String(amount));
  assert.equal(sim.findByMerchantPaymentId("pay_fraction"), undefined);       // no hold for 96.00 was created

  const held = await provider.hold(holdRequest);
  for (const amount of [95.999, 96.004, 0.001]) {
    assert.equal(await post(`${held.providerPaymentId}/completion`, { amount }), 400, String(amount));
    assert.equal(await post(`${held.providerPaymentId}/cancel`, { amount }), 400, String(amount));
  }
  const untouched = (await provider.details(held.providerPaymentId))!;
  assert.deepEqual([untouched.status, untouched.confirmedTetri, untouched.returnedTetri], ["held", 0, 0]);

  // Exact two-decimal amounts still pass, including ones a float cannot hold exactly.
  for (const [amount, tetri] of [[0.07, 7], [0.1, 10], [1234.56, 123456], [96, 9600]] as const) {
    assert.equal(await execution(amount, `pay_${tetri}`), 200, String(amount));
    assert.equal(sim.findByMerchantPaymentId(`pay_${tetri}`)!.amount, amount);
  }
});
