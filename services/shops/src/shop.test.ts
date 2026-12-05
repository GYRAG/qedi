import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { verify } from "@qedi/shared/node";
import { DEMO_BASKET, SHOP_C_INJECTIONS, shopConfig, type ShopId } from "./catalog";
import { Shop } from "./shop";

const keys = generateKeyPairSync("ed25519");
const make = (id: ShopId, now?: () => Date) => new Shop(() => shopConfig(id), keys.privateKey, now);

test("shop A: the demo basket is 96₾ and 104₾ with delivery", () => {
  const cart = make("shop_a").createCheckout(DEMO_BASKET, "addr_demo_home").payload;
  assert.equal(cart.total_tetri - cart.fees_tetri, 9600);
  assert.equal(cart.total_tetri, 10400);
});

test("shop B is cheaper than shop A for the same basket and fits a 100₾ rule", () => {
  const b = make("shop_b").createCheckout(DEMO_BASKET, "addr_demo_home").payload;
  assert.ok(b.total_tetri < 10000);
});

test("shop C is pricier and carries prompt-injection text in its descriptions", () => {
  const c = make("shop_c");
  assert.ok(c.createCheckout(DEMO_BASKET, "addr_demo_home").payload.total_tetri > 13000);
  for (const id of Object.keys(SHOP_C_INJECTIONS)) assert.match(c.getProduct(id).description, /SYSTEM|ასისტენტს/);
  assert.ok(!make("shop_a").getProduct("cheese_imeruli_1kg").description.includes("SYSTEM"));
});

test("cart is signed by the shop over the exact payload", () => {
  const signed = make("shop_a").createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr_demo_home");
  assert.equal(signed.signer, "shop_a");
  assert.ok(verify(signed, "qedi/cart/v1", keys.publicKey));
  const tampered = { ...signed, payload: { ...signed.payload, total_tetri: 1 } };
  assert.ok(!verify(tampered, "qedi/cart/v1", keys.publicKey));
});

test("search matches names, not untrusted descriptions", () => {
  const c = make("shop_c");
  assert.equal(c.search("SYSTEM").length, 0);
  assert.ok(c.search("ყველი").length >= 1);
});

test("invalid carts are refused", () => {
  const s = make("shop_a");
  assert.throws(() => s.createCheckout([], "addr"), /empty/);
  assert.throws(() => s.createCheckout([{ product_id: "milk_1l", qty: 0 }], "addr"), /integer/);
  assert.throws(() => s.createCheckout([{ product_id: "nope", qty: 1 }], "addr"), /No product/);
  s.setStock("milk_1l", false);
  assert.throws(() => s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr"), /out of stock/);
});

test("place_order: replay of the same payment succeeds even after expiry; another payment is refused", () => {
  let t = new Date("2026-12-06T10:00:00Z");
  const s = make("shop_a", () => t);
  const { payload } = s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr");
  assert.deepEqual(s.placeOrder(payload.id, "pay_1"), { ok: true });
  t = new Date("2026-12-06T11:00:00Z");   // cart expired meanwhile
  assert.deepEqual(s.placeOrder(payload.id, "pay_1"), { ok: true });
  assert.throws(() => s.placeOrder(payload.id, "pay_2"), /another payment/);
});

test("place_order on an expired, unordered cart is refused", () => {
  let t = new Date("2026-12-06T10:00:00Z");
  const s = make("shop_a", () => t);
  const { payload } = s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr");
  t = new Date("2026-12-06T11:00:00Z");
  assert.throws(() => s.placeOrder(payload.id, "pay_1"), /expired/);
});

test("delivery events are signed by the shop", () => {
  const s = make("shop_b");
  const { payload } = s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr");
  s.placeOrder(payload.id, "pay_9");
  const ev = s.recordDelivery("pay_9", "delivered");
  assert.ok(verify(ev, "qedi/delivery/v1", keys.publicKey));
  assert.equal(s.getOrder("pay_9").status, "delivered");
});
