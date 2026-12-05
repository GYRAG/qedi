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

test("the agent chat streams events as they arrive, even with a Georgian letter split across chunks", async () => {
  const bytes = new TextEncoder().encode(
    'data: {"type":"step","text":"ვეძებ: „პური“"}\n\n' +
      'data: {"type":"decision","text":"x","data":{"payment_id":"pay_1","status":"unknown","reasons":[]}}\n\n' +
      'data: {"type":"done","text":"მზადაა"}\n\n',
  );
  let sent: unknown;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    // Cut inside the first Georgian letter's three bytes, then in the middle of the second event.
    const cuts = [0, 22, 80, bytes.length];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 1; i < cuts.length; i++) controller.enqueue(bytes.slice(cuts[i - 1], cuts[i]));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const events: unknown[] = [];
  await liveApi.chat("იყიდე პური", (e) => events.push(e));
  assert.deepEqual(sent, { message: "იყიდე პური" });
  assert.deepEqual(
    events.map((e) => (e as { type: string }).type),
    ["step", "decision", "done"],
  );
  assert.equal((events[0] as { text: string }).text, "ვეძებ: „პური“");
});

test("the agent's refusals before the stream keep their codes", async () => {
  respond(409, { error: { code: "NO_KEY", message: "The customer app hasn't handed the agent a key yet" } });
  await assert.rejects(liveApi.chat("hi", () => {}), (err: unknown) => err instanceof ApiError && err.code === "NO_KEY");
  respond(409, { error: { code: "BUSY", message: "busy" } });
  await assert.rejects(liveApi.resetChat(), (err: unknown) => err instanceof ApiError && err.code === "BUSY");
});


test("local signature proof cannot overwrite the bank's pending seal result", async () => {
  const paths: string[] = [];
  globalThis.fetch = async (url) => {
    paths.push(String(url));
    const body = String(url).startsWith("/api/demo/")
      ? { ok: true, signature_valid: true, binding_valid: true, seal: "pending" }
      : ["/api/payments", "/api/disputes"].includes(String(url)) ? [] : { ok: false, merkle_root: null, solana_tx: null, seal: "pending" };
    return Response.json(body);
  };
  const result = await liveApi.verifyReceipt("rcpt_test");
  assert.deepEqual(paths, ["/api/receipts/rcpt_test/verify", "/api/demo/receipts/rcpt_test/verify", "/api/payments", "/api/disputes"]);
  assert.equal(result.ok, false);
  assert.equal(result.seal, "pending");
  assert.equal(result.browser_valid, false, "missing signature evidence must not pass browser verification");
});

test("a bank without demo evidence still returns its canonical seal result", async () => {
  const seal = { ok: false, merkle_root: null, solana_tx: null, seal: "pending" };
  globalThis.fetch = async (url) => String(url).startsWith("/api/demo/")
    ? Response.json({ message: "Route not found" }, { status: 404 }) : Response.json(seal);
  assert.deepEqual(await liveApi.verifyReceipt("rcpt_test"), seal);
});
