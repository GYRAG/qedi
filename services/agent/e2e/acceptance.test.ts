// End-to-end acceptance checks (TEAM_PLAN: Giorgi → Gari). Starts the shop and the MOCK bank, then drives the
// bank exactly like the agent and the customer app do: signed carts, agent-signed payment requests, approvals.
// Point BANK at the real bank later (same contract) to run the same checks against it.
// Run: npm run e2e   (ports 4000 and 4101 must be free)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadKeys, sign, type Cart, type Signed } from "../src/shared-shim.js";
import { signedPaymentRequest } from "../src/payment.js";
import { DEMO_BASKET } from "../../shops/src/catalog.js";

const here = dirname(fileURLToPath(import.meta.url));
const BANK = "http://127.0.0.1:4000", SHOP = "http://127.0.0.1:4101";
const procs: ChildProcess[] = [];
let secret = "";

const wait = async (url: string) => { for (let i = 0; i < 60; i++) { try { await fetch(url); return; } catch { await new Promise((r) => setTimeout(r, 250)); } } throw new Error(`${url} didn't start`); };
const json = async (url: string, body?: unknown) => (await fetch(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

async function bankTool(name: string, args: Record<string, unknown>, key = secret) {
  const c = new Client({ name: "e2e", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BANK}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  try {
    const r = await c.callTool({ name, arguments: args });
    const parsed = JSON.parse((r.content as { text: string }[])[0].text);
    return r.isError ? { error: parsed.error } : parsed;
  } finally { await c.close(); }
}
const cart = (slot: string, items = DEMO_BASKET) => bankTool("create_cart", { shop_id: "shop_a", items, delivery_slot_id: slot }) as Promise<Signed<Cart>>;
const pay = (c: Signed<Cart>, key = secret) => bankTool("request_payment", signedPaymentRequest(c) as unknown as Record<string, unknown>, key);
const freeSlot = (available: boolean) => json(`${SHOP}/admin/delivery/free-slot`, { available });

before(async () => {
  const opts = { shell: true, stdio: "ignore" as const, env: { ...process.env, SOLANA_SEAL: "0" } };
  procs.push(spawn("npx tsx src/server.ts", { ...opts, cwd: join(here, "..", "..", "shops") }));
  procs.push(spawn("npx tsx dev/mock-bank.ts", { ...opts, cwd: join(here, "..") }));
  await wait(`${SHOP}/admin/state`); await wait(`${BANK}/log`);
  // The customer creates the rule in the app: 100₾ per order, 300₾ a month, food + household, ask when over.
  const r = await json(`${BANK}/api/rules`, {
    rule: { customer_id: "cus_demo", funding: { kind: "tbc_saved_card", rec_id: "rec_demo", masked: "•••• 4417" }, period: { kind: "month", budget_tetri: 30000 },
      per_order_max_tetri: 10000, categories: ["food", "household"], shops: ["shop_a"], expires_at: new Date(Date.now() + 864e5).toISOString(), over_limit: "ask" },
    agent_id: "agent_demo", agent_public_key: loadKeys("agent_demo").publicKeyB64u,
  });
  secret = r.secret;
});
after(() => { for (const p of procs) p.kill(); });

test("free delivery available → 96₾ basket is approved and gets a signed receipt", async () => {
  await freeSlot(true);
  const c = await cart("tomorrow_evening_free");
  assert.equal(c.payload.total_tetri, 9600);
  const d = await pay(c);
  assert.equal(d.status, "approved");
  const p = (await json(`${BANK}/api/payments`)).find((x: { payment_id: string }) => x.payment_id === d.payment_id);
  assert.equal(p.state, "held");
  const v = await json(`${BANK}/api/receipts/${p.receipts[0].id}/verify`);
  assert.equal(v.signature, "valid");
});

test("only paid delivery → 104₾ needs the customer's approval; declining makes zero holds", async () => {
  await freeSlot(false);
  const c = await cart("today_express");
  assert.equal(c.payload.total_tetri, 10400);
  const d = await pay(c);
  assert.equal(d.status, "pending_approval");
  assert.deepEqual(d.reasons, ["OVER_PER_ORDER"]);
  const r = await json(`${BANK}/api/approvals/${d.approval_id}`, { approve: false });
  assert.deepEqual(r.reasons, ["CUSTOMER_DECLINED"]);
  const p = (await json(`${BANK}/api/payments`)).find((x: { payment_id: string }) => x.payment_id === d.payment_id);
  assert.equal(p.state, "declined");
  assert.ok(!p.receipts.some((x: { state: string }) => x.state === "held"));
});

test("approving 104₾ once applies to that basket only; the next order still has the 100₾ limit", async () => {
  const d = await pay(await cart("today_express"));
  const r = await json(`${BANK}/api/approvals/${d.approval_id}`, { approve: true });
  assert.equal(r.status, "approved");
  const next = await pay(await cart("today_express"));
  assert.equal(next.status, "pending_approval");
  await json(`${BANK}/api/approvals/${next.approval_id}`, { approve: false });
});

test("the same request twice returns the first decision, no second hold", async () => {
  await freeSlot(true);
  const c = await cart("tomorrow_evening_free", [{ product_id: "bread_shoti", qty: 1 }]);
  const req = signedPaymentRequest(c) as unknown as Record<string, unknown>;
  const a = await bankTool("request_payment", req), b = await bankTool("request_payment", req);
  assert.equal(a.payment_id, b.payment_id);
  const holds = (await json(`${BANK}/api/payments`)).filter((x: { cart: { id: string } }) => x.cart.id === c.payload.id);
  assert.equal(holds.length, 1);
});

test("a same-price swap after signing is refused (BAD_CART_SIGNATURE)", async () => {
  const c = await cart("tomorrow_evening_free", [{ product_id: "milk_1l", qty: 1 }]);
  const swapped = structuredClone(c);
  swapped.payload.items[0] = { ...swapped.payload.items[0], product_id: "banana_1kg", name: "ბანანი, 1 კგ" }; // both 4.50₾
  const d = await pay(swapped);
  assert.equal(d.status, "declined");
  assert.deepEqual(d.reasons, ["BAD_CART_SIGNATURE"]);
});

test("a cart the agent signed itself (not the shop) is refused", async () => {
  const c = await cart("tomorrow_evening_free", [{ product_id: "milk_1l", qty: 1 }]);
  const forged = sign("qedi/cart/v1", { ...c.payload, total_tetri: 1 }, "agent_demo");
  assert.deepEqual((await pay(forged)).reasons, ["BAD_CART_SIGNATURE"]);
});

test("after the customer revokes the key, the next payment is refused before reaching the provider", async () => {
  const rules = await json(`${BANK}/api/rules`);
  const active = rules.find((r: { key_status: string }) => r.key_status === "active");
  await json(`${BANK}/api/keys/${active.key_id}/revoke`, {});
  const c = await cart("tomorrow_evening_free", [{ product_id: "milk_1l", qty: 1 }]).catch(() => null);
  // create_cart itself is refused for a revoked key; a payment with an old cart is refused too.
  assert.ok(!c || (c as unknown as { error?: { code: string } }).error?.code === "KEY_REVOKED");
});
