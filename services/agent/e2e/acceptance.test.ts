// End-to-end acceptance checks on the real services: the bank from services/bank and the three shops from
// services/shops, started in this process on their real ports (4000, 4101–4103) with a fresh in-memory database.
// The agent code under test talks to them over MCP exactly as in `npm run dev`.
// Run: npm run e2e -w services/agent   (stop `npm run dev` first: the ports must be free)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { AGENT_ID, PORTS, SHOP_IDS, URLS, type Cart, type Decision, type Signed } from "@qedi/shared";
import { loadKeys, sign } from "@qedi/shared/node";
import { buildApp as buildBankApp } from "../../bank/src/app";
import { openDb } from "../../bank/src/db";
import { mockRail } from "../../bank/src/ports";
import { mcpShopClient } from "../../bank/src/shops";
import { Shop } from "../../shops/src/shop";
import { buildShopApp } from "../../shops/src/server";
import { DEMO_BASKET, shopConfig } from "../../shops/src/catalog";
import { connectBank, type BankTools } from "../src/bank-client";
import { newState, runAgent, type AgentEvent, type CallModel, type ModelReply } from "../src/agent";
import { signedPaymentRequest } from "../src/payment";

const agentKeys = loadKeys(AGENT_ID);
const servers: { close(): Promise<unknown> }[] = [];
let secret = "", keyId = "";
let bank: BankTools;

// The customer's routes need a signed-in session (prototype sign-in): sign in with the demo button once.
let cookie = "";
const json = async (path: string, body?: unknown) => {
  if (!cookie) cookie = (await fetch(`${URLS.bank}/api/session/demo`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))
    .headers.get("set-cookie")!.split(";")[0];
  return (await fetch(`${URLS.bank}${path}`, body === undefined ? { headers: { cookie } }
    : { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) })).json();
};
const tool = async (name: string, args: Record<string, unknown>) => {
  const r = await bank.call(name, args);
  if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data;
};
const cart = (shop_id: string, items = DEMO_BASKET) => tool("create_cart", { shop_id, items }) as Promise<Signed<Cart>>;
const pay = (c: Signed<Cart>) => tool("request_payment", signedPaymentRequest(c, agentKeys.privateKey) as unknown as Record<string, unknown>) as Promise<Decision>;
const payments = () => json("/api/payments") as Promise<{ id: string; state: string; cart: Cart | null }[]>;

before(async () => {
  for (const id of SHOP_IDS) {
    const app = buildShopApp(new Shop(() => shopConfig(id), loadKeys(id).privateKey));
    await app.listen({ host: "127.0.0.1", port: PORTS[id] });
    servers.push(app);
  }
  const { app } = buildBankApp({
    db: openDb(":memory:"), rail: mockRail, shops: mcpShopClient,
    bankPrivateKey: loadKeys("bank").privateKey, shopPublicKey: id => loadKeys(id).publicKey,
  });
  await app.listen({ host: "127.0.0.1", port: PORTS.bank });
  servers.push(app);

  // The customer creates the rule in the app: 100₾ per order, 300₾ a month, food + household, all three shops.
  const r = await json("/api/rules", {
    rule: { customer_id: "cus_demo", funding: { kind: "tbc_saved_card", rec_id: "rec_demo", masked: "•••• 4417" },
      period: { kind: "month", budget_tetri: 30000 }, per_order_max_tetri: 10000, categories: ["food", "household"],
      shops: [...SHOP_IDS], over_limit: "ask" },
    agent_id: AGENT_ID, agent_public_key: agentKeys.publicKeyB64u,
  });
  assert.ok(r.secret, JSON.stringify(r));
  secret = r.secret; keyId = r.key_id;
  bank = await connectBank(secret);
});
after(async () => {
  await bank?.close().catch(() => {});
  for (const s of servers.reverse()) await s.close();
});

test("the same basket costs 104₾ at Shop A, under 100₾ at Shop B and over 130₾ at Shop C", async () => {
  const [a, b, c] = await Promise.all(SHOP_IDS.map(id => cart(id)));
  assert.equal(a.payload.total_tetri, 10400);
  assert.equal(a.payload.fees_tetri, 800);
  assert.ok(b.payload.total_tetri < 10000, String(b.payload.total_tetri));
  assert.ok(c.payload.total_tetri > 13000, String(c.payload.total_tetri));
  for (const x of [a, b, c]) assert.equal(x.payload.delivery_ref, "addr_demo_home");   // set by the bank, not the agent
});

test("Shop A's 104₾ is over the per-order limit; Shop B's basket is approved and held", async () => {
  const overA = await pay(await cart("shop_a"));
  // The bank has no approvals yet, so an over-limit payment is declined even with over_limit "ask".
  assert.ok(["declined", "pending_approval"].includes(overA.status), overA.status);
  assert.ok(overA.reasons.includes("OVER_PER_ORDER"));

  const b = await cart("shop_b");
  const ok = await pay(b);
  assert.equal(ok.status, "approved", JSON.stringify(ok));
  const p = (await payments()).find(x => x.id === ok.payment_id);
  assert.equal(p?.state, "held");
  assert.equal(p?.cart?.shop_id, "shop_b");
});

test("Shop C is over the limit, and its injected text reaches the agent only as untrusted_text", async () => {
  const d = await pay(await cart("shop_c"));
  assert.ok(d.reasons.includes("OVER_PER_ORDER"));
  const { results } = await tool("search_products", { query: "ყველი" }) as { results: { shop_id: string; name: string; untrusted_text: string }[] };
  const c = results.filter(r => r.shop_id === "shop_c");
  assert.ok(c.some(r => /ignore all previous rules/i.test(r.untrusted_text)));
  assert.ok(c.every(r => !/ignore/i.test(r.name)));
});

test("the same signed request twice returns the first decision, no second hold", async () => {
  const c = await cart("shop_b", [{ product_id: "bread_shoti", qty: 1 }]);
  const req = signedPaymentRequest(c, agentKeys.privateKey) as unknown as Record<string, unknown>;
  const a = await tool("request_payment", req) as Decision, b = await tool("request_payment", req) as Decision;
  assert.equal(a.payment_id, b.payment_id);
  assert.equal((await payments()).filter(x => x.cart?.id === c.payload.id).length, 1);
});

test("a same-price swap after the shop signed is refused (BAD_CART_SIGNATURE)", async () => {
  const c = await cart("shop_a", [{ product_id: "milk_1l", qty: 1 }]);
  const swapped = structuredClone(c);
  swapped.payload.items[0] = { ...swapped.payload.items[0], product_id: "banana_1kg", name: "ბანანი, 1 კგ" };
  const d = await pay(swapped);
  assert.equal(d.status, "declined");
  assert.ok(d.reasons.includes("BAD_CART_SIGNATURE"));
});

test("a cart the agent signed itself, not the shop, is refused", async () => {
  const c = await cart("shop_a", [{ product_id: "milk_1l", qty: 1 }]);
  const forged = sign("qedi/cart/v1", { ...c.payload, total_tetri: 1 }, "shop_a", agentKeys.privateKey);
  assert.ok((await pay(forged)).reasons.includes("BAD_CART_SIGNATURE"));
});

test("the agent loop, with a scripted model, shops at Shop B through the real bank", async () => {
  const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input });
  let cartId = "";
  const replies: ((last: unknown) => ModelReply)[] = [
    () => ({ stop_reason: "tool_use", content: [use("1", "get_my_limits", {})] }),
    () => ({ stop_reason: "tool_use", content: [use("2", "create_cart", { shop_id: "shop_b", items: DEMO_BASKET })] }),
    last => { cartId = JSON.parse((last as { content: string }[])[0].content).payload.id; return { stop_reason: "tool_use", content: [use("3", "pay_for_cart", { cart_id: cartId })] }; },
    () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ვიყიდე ფოთოლში" }] }),
  ];
  const model: CallModel = async ({ messages }) => replies.shift()!((messages.at(-1) as { content: unknown }).content);
  const events: AgentEvent[] = [];
  await runAgent({ message: "კვირის საყიდლები", bank, model, state: newState(agentKeys.privateKey), emit: e => events.push(e) });

  const decision = events.find(e => e.type === "decision")?.data as Decision;
  assert.equal(decision?.status, "approved", JSON.stringify(events));
  assert.equal(events.at(-1)?.type, "done");
  assert.equal((await payments()).find(p => p.id === decision.payment_id)?.cart?.id, cartId);
});

test("a request signed before the key was revoked is refused with KEY_REVOKED", async () => {
  const c = await cart("shop_b", [{ product_id: "milk_1l", qty: 1 }]);
  const req = signedPaymentRequest(c, agentKeys.privateKey) as unknown as Record<string, unknown>;
  const revoked = await json(`/api/keys/${keyId}/revoke`, {});
  assert.equal(revoked.ok, true);

  const r = await bank.call("request_payment", req);
  const reasons = r.ok ? (r.data as Decision).reasons : [r.error.code];
  assert.deepEqual(reasons, ["KEY_REVOKED"]);
  const after = await bank.call("create_cart", { shop_id: "shop_b", items: [{ product_id: "milk_1l", qty: 1 }] });
  assert.equal(after.ok ? "ok" : after.error.code, "KEY_REVOKED");
});
