// MOCK: one signed fixture cart through the RUNNING local bank and full simulator.
// This creates and revokes only its own test key; it leaves the simulated hold recorded.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { URLS, loadKeys, newId, publicKeyToB64u, sign, verify, type Cart, type Decision, type Receipt, type Signed } from "@qedi/shared/node";
import { MOCK_SAVED_CARD } from "./simulator";

assert.equal(process.env.TBC_MODE, "mock", "Run only with TBC_MODE=mock");
for (const [service, url] of Object.entries(URLS)) {
  const response = await fetch(url + (service === "web" ? "/" : "/health"));
  assert.equal(response.status, 200, `${service} must be running`);
}
const health = await (await fetch(URLS.tbc_mock + "/health")).json() as { mode: string };
assert.equal(health.mode, "simulator");
const stats = async () => await (await fetch(URLS.tbc_mock + "/admin/stats")).json() as { execution: number; completion: number };
const before = await stats();
const agent = loadKeys("agent_demo");
const created = await fetch(URLS.bank + "/api/rules", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ agent_id: "agent_demo", agent_public_key: publicKeyToB64u(agent.publicKey), rule: {
    customer_id: "cus_demo", funding: { kind: "tbc_saved_card", rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
    total_budget_tetri: 10000, per_order_max_tetri: 10000, categories: ["food"], shops: ["shop_a"], over_limit: "decline",
  } }),
});
assert.equal(created.status, 200, "Use a dedicated dev checkout without an active customer key; no existing key is modified");
const { secret, key_id } = await created.json() as { secret: string; key_id: string };
const client = new Client({ name: "rails-smoke-fixture", version: "1" });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(URLS.bank + "/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${secret}` } },
  }));
  const cart: Cart = {
    id: newId("cart"), shop_id: "shop_a", items: [{ product_id: "fixture_food", name: "სატესტო კალათა", category: "food", qty: 1, unit_price_tetri: 9600 }],
    fees_tetri: 0, total_tetri: 9600, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: new Date(Date.now() + 600000).toISOString(),
  };
  const request = sign("qedi/payment-request/v1", {
    cart: sign("qedi/cart/v1", cart, "shop_a", loadKeys("shop_a").privateKey),
    idempotency_key: newId("pay"), agent_id: "agent_demo", ts: new Date().toISOString(),
  }, "agent_demo", agent.privateKey);
  const result = await client.callTool({ name: "request_payment", arguments: request as unknown as Record<string, unknown> });
  assert.notEqual(result.isError, true);
  const decision = result.structuredContent as unknown as Decision;
  assert.equal(decision.status, "approved");
  const rows = await (await fetch(URLS.bank + "/api/payments")).json() as { id: string; state: string; receipts: Signed<Receipt>[] }[];
  const row = rows.find(p => p.id === decision.payment_id)!;
  assert.equal(row.state, "held");
  assert.equal(verify(row.receipts.at(-1)!, "qedi/receipt/v1", loadKeys("bank").publicKey), true);
  const after = await stats();
  assert.equal(after.execution - before.execution, 1);
  assert.equal(after.completion - before.completion, 0);
  console.log(JSON.stringify({ services: "7/7 HTTP 200", mode: "simulator", payment_id: row.id, state: row.state,
    amount_tetri: 9600, provider_executions: 1, provider_captures: 0, bank_receipt_verified: true,
    fixtures: ["customer confirmation", "signed cart", "saved card"], shop_order: "not demonstrated (shop MCP is a stub on main)" }));
} finally {
  await client.close();
  await fetch(URLS.bank + `/api/keys/${key_id}/revoke`, { method: "POST" });
}
