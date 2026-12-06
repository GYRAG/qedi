import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { DELIVERY_REF, type Cart, type Decision, type Signed } from "@qedi/shared/node";
import { buildApp } from "./app";
import { baseRule, makeDeps } from "./test-helpers";
import { signedIn } from "./test-passkey";

test("end to end over HTTP and MCP: rule, key, cart, payment", async () => {
  const k = makeDeps();
  const { app } = buildApp(k.deps);
  await app.listen({ host: "127.0.0.1", port: 0 });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  try {
    const signIn = await fetch(base + "/api/session/demo", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const cookie = signIn.headers.get("set-cookie")!.split(";")[0];
    const created = await fetch(base + "/api/rules", {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ rule: baseRule, agent_id: "agent_demo", agent_public_key: k.agentPublicKey }),
    });
    assert.equal(created.status, 200);
    const { secret } = await created.json() as { secret: string };

    const anonymous = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(anonymous.status, 401);

    const client = new Client({ name: "test-agent", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
    const call = async <T>(name: string, args: object) => {
      const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
      return { result, value: result.structuredContent as T };
    };

    const limits = (await call<{ remaining: { period_tetri: number } }>("get_my_limits", {})).value;
    assert.equal(limits.remaining.period_tetri, 30_000);

    const cart = (await call<Signed<Cart>>("create_cart", { shop_id: "shop_a", items: [{ product_id: "milk", qty: 2 }] })).value;
    assert.equal(cart.payload.delivery_ref, DELIVERY_REF);
    assert.equal(cart.payload.total_tetri, 900);

    const decision = (await call<Decision>("request_payment", k.request(cart))).value;
    assert.deepEqual([decision.status, decision.reasons], ["approved", []]);
    assert.equal((await call<{ state: string }>("get_payment_status", { payment_id: decision.payment_id })).value.state, "held");

    const refused = await call("create_cart", { shop_id: "shop_c", items: [{ product_id: "milk", qty: 1 }] });
    assert.equal(refused.result.isError, true);

    const payments = await (await fetch(base + "/api/payments")).json() as { state: string; receipts: unknown[] }[];
    assert.deepEqual([payments[0].state, payments[0].receipts.length], ["held", 3]);
    await client.close();
  } finally {
    await app.close();
  }
});

test("/tbc/callback answers 200 to anything, as TBC asks", async () => {
  const { app } = buildApp(makeDeps().deps);
  for (const payload of [{ PaymentId: "nobody" }, { junk: true }]) {
    const res = await app.inject({ method: "POST", url: "/tbc/callback", payload });
    assert.deepEqual([res.statusCode, res.json()], [200, { ok: true }]);
  }
});

test("approval routes are mounted", async () => {
  const { app } = buildApp(makeDeps().deps);
  const b = await signedIn(app);
  const list = await b.get("/api/approvals");
  assert.deepEqual([list.statusCode, list.json()], [200, []]);
  const answer = await b.post("/api/approvals/appr_none", { approve: true });
  assert.deepEqual([answer.statusCode, answer.json().error.code], [404, "NOT_FOUND"]);
});

test("cancel and shop-event routes are mounted", async () => {
  const { app } = buildApp(makeDeps().deps);
  const b = await signedIn(app);
  const cancel = await b.post("/api/payments/pay_none/cancel");
  assert.deepEqual([cancel.statusCode, cancel.json().error.code], [404, "NOT_FOUND"]);
  const event = await app.inject({ method: "POST", url: "/shop-events", payload: { junk: true } });
  assert.deepEqual([event.statusCode, event.json().error.code], [400, "INVALID_REQUEST"]);
  const shops = await app.inject({ method: "GET", url: "/api/shops" });
  assert.deepEqual([shops.statusCode, shops.json().length], [200, 3]);
  const task = await b.post("/api/tasks", { max_tetri: 6_000, expires_at: "2099-01-01T00:00:00.000Z" });
  assert.deepEqual([task.statusCode, task.json().error.code], [409, "NO_ACTIVE_KEY"]);
});

test("dispute routes are mounted", async () => {
  const { app } = buildApp(makeDeps().deps);
  const list = await app.inject({ method: "GET", url: "/api/disputes" });
  assert.deepEqual([list.statusCode, list.json()], [200, []]);
  const file = await (await signedIn(app)).post("/api/disputes", { payment_id: "pay_none", text: "Never delivered" });
  assert.deepEqual([file.statusCode, file.json().error.code], [404, "NOT_FOUND"]);
  const confirm = await app.inject({ method: "POST", url: "/api/disputes/disp_none/confirm", payload: { confirm: true } });
  assert.deepEqual([confirm.statusCode, confirm.json().error.code], [404, "NOT_FOUND"]);
});
