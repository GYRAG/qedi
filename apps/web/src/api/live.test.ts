// The live client against a stubbed fetch: a route the bank doesn't serve yet must read as
// "not available", never as empty data, while the bank's own errors keep their codes.

import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { liveApi } from "./live";
import { ApiError, NOT_AVAILABLE, unlessMissing } from "./types";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const respond = (status: number, body: unknown) => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
};

test("a route the bank doesn't have yet is NOT_AVAILABLE, not an empty list", async () => {
  respond(404, { message: "Route GET:/api/cards not found", error: "Not Found", statusCode: 404 });
  await assert.rejects(liveApi.listCards(), (err: unknown) => err instanceof ApiError && err.code === NOT_AVAILABLE);
  respond(404, { message: "Route GET:/api/approvals not found", error: "Not Found", statusCode: 404 });
  assert.equal(await unlessMissing(liveApi.listApprovals()), null);
});

test("the bank's own 404 keeps its code", async () => {
  respond(404, { error: { code: "PAYMENT_NOT_FOUND", message: "No such payment" } });
  await assert.rejects(liveApi.cancelHold("pay_x"), (err: unknown) => err instanceof ApiError && err.code === "PAYMENT_NOT_FOUND");
  await assert.rejects(unlessMissing(liveApi.cancelHold("pay_x")), (err: unknown) => err instanceof ApiError);
});

test("an empty list from the bank stays an empty list", async () => {
  respond(200, []);
  assert.deepEqual(await unlessMissing(liveApi.listCards()), []);
});
