import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { verify, type Decision } from "@qedi/shared/node";
import { buildApp } from "../app";
import { createBank } from "../bank";
import { openDb } from "../db";
import { baseRule, item, makeDeps } from "../test-helpers";
import { configuredRail } from "./config";
import { TbcRail } from "./rail";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "./simulator";
import { TbcClient } from "./tbc-client";

// MOCK: signed shop carts, customer rule confirmation and throwaway keys come from
// the existing bank fixtures. Bank/MCP, SQLite, TbcRail and HTTP TbcClient are real code.
async function start(t: TestContext) {
  const mock = await startMockTbc();
  const k = makeDeps();
  k.deps.db.close();
  const dir = mkdtempSync(join(tmpdir(), "qedi-rails-test-"));
  const file = join(dir, "bank.db");
  k.deps.db = openDb(file);
  const provider = new TbcClient({ mode: "mock", baseUrl: mock.url, ...MOCK_CREDENTIALS });
  k.deps.rail = new TbcRail(provider); // no simulator-only merchant-reference lookup
  const { app, bank } = buildApp(k.deps);
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const client = new Client({ name: "rails-regression", version: "1" });
  t.after(async () => {
    await client.close();
    await app.close();
    k.deps.db.close();
    await mock.close();
    rmSync(dir, { recursive: true }); // only this test's mkdtemp directory
  });
  const response = await fetch(base + "/api/rules", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ rule: { ...baseRule,
      funding: { kind: "tbc_saved_card", rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
      period: { kind: "month", budget_tetri: 10000 }, per_order_max_tetri: 10000,
    }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey }),
  });
  assert.equal(response.status, 200);
  const { secret, key_id } = await response.json() as { secret: string; key_id: string };
  await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${secret}` } },
  }));
  const call = async <T>(name: string, args: object): Promise<T> => {
    const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
    assert.notEqual(result.isError, true);
    return result.structuredContent as T;
  };
  const remaining = async () => (await call<{ remaining: { period_tetri: number } }>("get_my_limits", {})).remaining.period_tetri;
  return { ...k, ...mock, app, bank, base, file, provider, call, remaining, key_id };
}

test("HTTP rule -> signed MCP request -> bank -> Rail -> HTTP simulator: 104 declined, 96 held once", async t => {
  const k = await start(t);
  const expensive = k.makeCart([item("food", 9600)], { fees_tetri: 800, total_tetri: 10400 });
  const declined = await k.call<Decision>("request_payment", k.request(expensive));
  assert.equal(declined.status, "declined");
  assert.ok(declined.reasons.includes("OVER_PER_ORDER"));
  assert.equal(k.sim.stats.execution, 0);
  assert.equal(await k.remaining(), 10000);
  const cheap = k.makeCart([item("food", 9600)]);
  assert.notEqual(cheap.payload.id, expensive.payload.id);
  const request = k.request(cheap);
  const decision = await k.call<Decision>("request_payment", request);
  assert.equal(decision.status, "approved");
  assert.equal(k.sim.stats.execution, 1);
  assert.equal(k.sim.stats.details, 1);
  assert.equal(await k.remaining(), 400);
  const row = k.bank.listPayments().find(p => p.id === decision.payment_id)!;
  assert.equal(row.state, "held");
  assert.equal(row.tbc_pay_id, k.sim.findByMerchantPaymentId(row.id)?.payId);
  assert.equal(row.amount_tetri, 9600);
  const receipt = row.receipts.at(-1)!;
  assert.equal(receipt.payload.state, "held");
  assert.equal(receipt.payload.payment_id, row.id);
  assert.equal(receipt.payload.amount_tetri, row.amount_tetri);
  assert.equal(verify(receipt, "qedi/receipt/v1", k.keys.bank.publicKey), true);
  assert.ok(k.bank.recentEvents().some(e => e.kind === "payment.state" && e.subject_id === row.id));
  assert.deepEqual(await k.call("request_payment", request), decision);
  assert.equal(k.sim.stats.execution, 1);
  assert.equal(k.sim.stats.completion, 0); // held is not captured
});

for (const fault of ["drop", "unknown_400"] as const) {
  test(`${fault}: bank persists unknown and keeps 9600 reserved across reopen and retry`, async t => {
    const k = await start(t);
    if (fault === "drop") k.sim.next("drop");
    else {
      const original = globalThis.fetch;
      t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const response = await original(input, init);
        // The provider accepts the hold, then an unfamiliar 400 replaces its acknowledgement.
        if (String(input) !== k.url + "/v1/tpay/payments/execution") return response;
        await response.arrayBuffer();
        return new Response(JSON.stringify({ resultCode: "future_provider_code" }), { status: 400 });
      });
    }
    const request = k.request(k.makeCart([item("food", 9600)]));
    const decision = await k.call<Decision>("request_payment", request);
    assert.equal(decision.status, "unknown");
    assert.equal(k.sim.findByMerchantPaymentId(decision.payment_id)?.status, "WaitingConfirm");
    assert.equal(k.sim.stats.execution, 1);
    assert.equal(await k.remaining(), 400);
    assert.deepEqual(await k.call("request_payment", request), decision);
    assert.equal((await k.call<{ state: string }>("get_payment_status", { payment_id: decision.payment_id })).state, "unknown");
    // Reopen the actual persisted SQLite file, with the same provider but a new bank instance.
    const reopenedDb = openDb(k.file);
    try {
      const restarted = createBank({ ...k.deps, db: reopenedDb });
      assert.equal(restarted.listPayments()[0].state, "unknown");
      assert.equal(restarted.limits(k.key_id).remaining.period_tetri, 400);
      assert.deepEqual(await restarted.requestPayment(k.key_id, request), decision);
    } finally { reopenedDb.close(); }
    assert.equal(k.sim.stats.execution, 1);
    assert.equal(k.sim.stats.completion, 0);
  });
}

test("independently verified Failed payment declines and restores the bank budget", async t => {
  const k = await start(t);
  k.sim.next("decline");
  const decision = await k.call<Decision>("request_payment", k.request(k.makeCart([item("food", 9600)])));
  assert.equal(decision.status, "declined");
  assert.equal(k.sim.stats.details, 1);
  assert.equal(k.bank.listPayments()[0].state, "declined");
  assert.equal(await k.remaining(), 10000);
});

for (const fault of ["reference", "payId", "amount", "currency", "processing", "preAuth"] as const) {
  test(`mismatched ${fault} provider evidence never becomes an approved bank hold`, async t => {
    const k = await start(t);
    const details = k.provider.details.bind(k.provider);
    k.provider.details = async id => {
      const p = (await details(id))!;
      if (fault === "reference") return { ...p, merchantReference: "pay_foreign" };
      if (fault === "payId") return { ...p, providerPaymentId: "foreign" };
      if (fault === "amount") return { ...p, amountTetri: 9500 };
      if (fault === "currency") return { ...p, currency: "USD" };
      if (fault === "processing") return { ...p, status: "processing" };
      return { ...p, preAuth: undefined };
    };
    const result = await k.call<Decision>("request_payment", k.request(k.makeCart([item("food", 9600)])));
    assert.equal(result.status, "unknown");
    assert.equal(k.bank.listPayments()[0].state, "unknown");
    assert.equal(await k.remaining(), 400);
    assert.equal(k.sim.stats.execution, 1);
  });
}

test("runtime configuration enables only the labelled local simulator", () => {
  assert.equal(configuredRail("mock").label, "simulator");
  assert.throws(() => configuredRail("sandbox"), /not confirmed/);
  assert.throws(() => configuredRail("production"), /not confirmed/);
});
