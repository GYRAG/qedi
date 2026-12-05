import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { techShop, DEMO_BASKET, SAME_PRICE_SWAP } from "../src/catalog.js";
import { Shop } from "../src/shop.js";
import { loadKeys, verify } from "../src/shared-shim.js";
import { app, shop as live } from "../src/app.js";

const fresh = () => new Shop(techShop(), techShop);

test("catalog: ~30 phones and ~30 headphones, unique ids, integer tetri", () => {
  const p = techShop().products;
  assert.ok(p.filter((x) => x.kind === "phone").length >= 30);
  assert.ok(p.filter((x) => x.kind === "headphones").length >= 30);
  assert.equal(new Set(p.map((x) => x.product_id)).size, p.length);
  assert.ok(p.every((x) => Number.isInteger(x.price_tetri) && x.price_tetri > 0));
});

test("search: Georgian words, filters and sort", () => {
  const s = fresh();
  const anc = s.search({ query: "ყურსასმენი ხმის დახშობა", max_price_tetri: 30000, sort: "price_asc" });
  assert.ok(anc.length > 0);
  assert.ok(anc.every((p) => p.kind === "headphones" && p.specs.anc === true && p.price_tetri <= 30000));
  assert.ok(anc.every((p, i) => i === 0 || anc[i - 1].price_tetri <= p.price_tetri));
  assert.ok(s.search({ query: "iphone 256gb" }).every((p) => p.brand === "Apple"));
  assert.ok(s.search({ kind: "phone", brand: "samsung" }).length >= 10);
});

test("checkout: courier keeps the demo basket under 300₾, express goes over", () => {
  const s = fresh();
  assert.equal(s.createCheckout(DEMO_BASKET, "addr", "courier_tomorrow").payload.total_tetri, 28900);
  assert.equal(s.createCheckout(DEMO_BASKET, "addr", "express_today").payload.total_tetri, 30400);
  assert.equal(s.createCheckout(DEMO_BASKET, "addr").payload.fees_tetri, 0);   // pickup is the cheapest
  s.setFreeSlot(false);
  assert.equal(s.createCheckout(DEMO_BASKET, "addr").payload.fees_tetri, 1000);
});

test("same-price swap pair really has the same price", () => {
  const s = fresh();
  assert.equal(s.getProduct(SAME_PRICE_SWAP.from).price_tetri, s.getProduct(SAME_PRICE_SWAP.to).price_tetri);
});

test("out of stock and unknown slots are refused", () => {
  const s = fresh();
  assert.throws(() => s.createCheckout([{ product_id: "xiaomi-redmi-a3-4-128gb-black", qty: 1 }], "addr"), /out of stock/);
  assert.throws(() => s.createCheckout(DEMO_BASKET, "addr", "drone"), /No delivery slot/);
});

test("place_order: works with the cart passed back (other instance), refuses a foreign signature and reuse", () => {
  const a = fresh(), b = fresh();
  const signed = a.createCheckout(DEMO_BASKET, "addr", "courier_tomorrow");
  assert.ok(verify(signed, loadKeys("shop_a").publicKeyB64u));
  assert.deepEqual(b.placeOrder(signed.payload.id, "pay_1", signed), { ok: true, order_id: "pay_1" });
  assert.throws(() => b.placeOrder(signed.payload.id, "pay_2", signed), /already ordered/);
  const forged = { ...signed, payload: { ...signed.payload, total_tetri: 1 } };
  assert.throws(() => fresh().placeOrder(forged.payload.id, "pay_3", forged), /not signed by this shop/);
});

test("MCP over HTTP: search, delivery options, signed checkout", async () => {
  live.reset();
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await c.callTool({ name, arguments: args })).content as { text: string }[])[0].text);
  try {
    const tools = (await c.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ["create_checkout", "get_delivery_options", "get_order", "get_product", "place_order", "search_products"]);
    const r = await call("search_products", { query: "JBL", kind: "headphones", anc: true });
    assert.ok(r.results.length >= 4 && r.results.every((p: { brand: string }) => p.brand === "JBL"));
    assert.equal((await call("get_delivery_options", {})).slots.length, 3);
    const cart = await call("create_checkout", { items: DEMO_BASKET, delivery_ref: "addr_demo_home", delivery_slot_id: "courier_tomorrow" });
    assert.equal(cart.payload.total_tetri, 28900);
    assert.equal(cart.domain, "qedi/cart/v1");
  } finally {
    await c.close();
    server.close();
  }
});
