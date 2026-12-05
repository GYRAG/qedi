import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_BASKET, shopA } from "../src/catalog.js";
import { Shop, ShopError } from "../src/shop.js";
import { loadKeys, verify } from "../src/shared-shim.js";

const fresh = () => new Shop(shopA(), shopA);

test("demo basket is 96₾ and the free evening slot keeps it at 96₾", () => {
  const s = fresh();
  const signed = s.createCheckout(DEMO_BASKET, "addr_demo_home", "tomorrow_evening_free");
  assert.equal(signed.payload.total_tetri, 9600);
  assert.equal(signed.payload.fees_tetri, 0);
});

test("paid delivery makes the same basket 104₾", () => {
  const signed = fresh().createCheckout(DEMO_BASKET, "addr_demo_home", "today_express");
  assert.equal(signed.payload.total_tetri, 10400);
  assert.equal(signed.payload.fees_tetri, 800);
});

test("without a slot the cheapest available one is used; when the free slot is gone it is 104₾", () => {
  const s = fresh();
  assert.equal(s.createCheckout(DEMO_BASKET, "addr_demo_home").payload.total_tetri, 9600);
  s.setFreeSlot(false);
  assert.equal(s.createCheckout(DEMO_BASKET, "addr_demo_home").payload.total_tetri, 10400);
  assert.throws(() => s.createCheckout(DEMO_BASKET, "addr_demo_home", "tomorrow_evening_free"), (e: ShopError) => e.code === "SLOT_UNAVAILABLE");
});

test("cart total equals items plus fees, and the shop signature verifies with the cart domain", () => {
  const signed = fresh().createCheckout([{ product_id: "milk_1l", qty: 3 }], "addr_demo_home", "today_express");
  const c = signed.payload;
  assert.equal(c.total_tetri, c.items.reduce((s, i) => s + i.qty * i.unit_price_tetri, 0) + c.fees_tetri);
  assert.equal(signed.domain, "qedi/cart/v1");
  assert.equal(signed.signer, "shop_a");
  assert.ok(verify(signed, loadKeys("shop_a").publicKeyB64u));
});

test("a changed item breaks the signature (same-price swap is caught)", () => {
  const signed = fresh().createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr_demo_home");
  const tampered = structuredClone(signed);
  tampered.payload.items[0].product_id = "banana_1kg"; // same price, 450 tetri
  tampered.payload.items[0].name = "ბანანი, 1 კგ";
  assert.equal(tampered.payload.total_tetri, signed.payload.total_tetri);
  assert.equal(verify(tampered, loadKeys("shop_a").publicKeyB64u), false);
});

test("invalid carts are rejected", () => {
  const s = fresh();
  const code = (fn: () => unknown) => { try { fn(); return "none"; } catch (e) { return (e as ShopError).code; } };
  assert.equal(code(() => s.createCheckout([], "addr_demo_home")), "INVALID_CART");
  assert.equal(code(() => s.createCheckout([{ product_id: "milk_1l", qty: 0 }], "addr_demo_home")), "INVALID_CART");
  assert.equal(code(() => s.createCheckout([{ product_id: "milk_1l", qty: 1.5 }], "addr_demo_home")), "INVALID_CART");
  assert.equal(code(() => s.createCheckout([{ product_id: "nope", qty: 1 }], "addr_demo_home")), "UNKNOWN_PRODUCT");
  assert.equal(code(() => s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "")), "INVALID_CART");
  s.setStock("milk_1l", false);
  assert.equal(code(() => s.createCheckout([{ product_id: "milk_1l", qty: 1 }], "addr_demo_home")), "OUT_OF_STOCK");
});

test("a cart can be ordered once, and delivery events are signed", () => {
  const s = fresh();
  const cart = s.createCheckout([{ product_id: "bread_shoti", qty: 1 }], "addr_demo_home").payload;
  s.placeOrder(cart.id, "pay_1");
  s.placeOrder(cart.id, "pay_1"); // repeat for the same payment is harmless
  assert.throws(() => s.placeOrder(cart.id, "pay_2"), (e: ShopError) => e.code === "CART_ALREADY_USED");
  const ev = s.recordDelivery("pay_1", "wrong_item", "წითელი ნაცვლად შავისა");
  assert.equal(ev.domain, "qedi/delivery/v1");
  assert.equal(s.getOrder("pay_1").status, "wrong_item");
});

test("expired carts can't be ordered", () => {
  let t = new Date("2026-12-05T12:00:00Z");
  const s = new Shop(shopA(), shopA, () => t);
  const cart = s.createCheckout([{ product_id: "bread_shoti", qty: 1 }], "addr_demo_home").payload;
  t = new Date("2026-12-05T12:11:00Z");
  assert.throws(() => s.placeOrder(cart.id, "pay_1"), (e: ShopError) => e.code === "CART_EXPIRED");
});
