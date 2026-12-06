import assert from "node:assert/strict";
import { test } from "node:test";
import type { Cart } from "@qedi/shared";
import { applyEvent, type ChatTurn } from "./chat";
import { activeLimit, comparisonOf } from "./offers";

const cart = (id: string, shop_id: string, items: [number, number][], fees_tetri: number): Cart => ({
  id, shop_id, fees_tetri, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: "2026-12-06T10:10:00.000Z",
  items: items.map(([qty, unit_price_tetri], i) => ({ product_id: `p${i}`, name: `item ${i}`, category: "food", qty, unit_price_tetri })),
  total_tetri: items.reduce((s, [q, u]) => s + q * u, 0) + fees_tetri,
});
// The demo's weekly basket: 96 ₾ + 8 ₾ at shop A, 88.20 ₾ + 5 ₾ at shop B.
const shopA = cart("cart_a", "shop_a", [[1, 6_000], [2, 1_800]], 800);
const shopB = cart("cart_b", "shop_b", [[1, 5_520], [2, 1_650]], 500);

function turnWith(steps: unknown[]): ChatTurn {
  let turn: ChatTurn = { id: 1, message: "კვირის კალათა", items: [], state: "running" };
  for (const data of steps) turn = applyEvent(turn, { type: "step", text: "…", data });
  return turn;
}

test("the agent's carts are compared cheapest first against the per-order limit, with what's left or over", () => {
  assert.equal(shopA.total_tetri, 10_400);
  assert.equal(shopB.total_tetri, 9_320);
  const c = comparisonOf(turnWith([
    { tool: "get_my_limits", input: {} },
    { tool: "get_my_limits", limits: { summary: "…", remaining: { total_tetri: 50_000, per_order_tetri: 10_000 }, shops: [], expires_at: "" } },
    { tool: "create_cart", input: { shop_id: "shop_a" } },
    { tool: "create_cart", cart: shopA },
    { tool: "create_cart", cart: shopB },
    { tool: "pay_for_cart", input: { cart_id: "cart_b" } },
  ]));
  assert.deepEqual(c.limit, { limit_tetri: 10_000, binding: { kind: "per_order" }, budget_left_tetri: 50_000 });
  assert.deepEqual(c.offers.map((o) => [o.cart.shop_id, o.basket_tetri, o.cart.fees_tetri, o.cart.total_tetri, o.fits, o.diff_tetri, o.chosen]), [
    ["shop_b", 8_820, 500, 9_320, true, 680, true],
    ["shop_a", 9_600, 800, 10_400, false, 400, false],
  ]);
});

test("the smallest limit binds: a task cap or a spent budget can be tighter than the per-order cap", () => {
  assert.deepEqual(activeLimit({ remaining: { per_order_tetri: 10_000, total_tetri: 50_000 }, task: { remaining_tetri: 9_000 } }),
    { limit_tetri: 9_000, binding: { kind: "task" }, budget_left_tetri: 50_000 });
  assert.deepEqual(activeLimit({ remaining: { per_order_tetri: 10_000, period_tetri: 4_000, period_kind: "week", total_tetri: 50_000 } }),
    { limit_tetri: 4_000, binding: { kind: "period", period: "week" } });
  assert.deepEqual(activeLimit({ remaining: { per_order_tetri: 10_000, total_tetri: 10_000 } }),
    { limit_tetri: 10_000, binding: { kind: "per_order" }, budget_left_tetri: 10_000 });   // a tie names the per-order cap
  assert.equal(activeLimit({ remaining: {} }), undefined);
  assert.equal(activeLimit("nonsense"), undefined);
});

test("a cart exactly at the limit fits; steps that aren't carts or limits are ignored, and a repeated cart counts once", () => {
  const atLimit = cart("cart_c", "shop_c", [[1, 9_500]], 500);
  const c = comparisonOf(turnWith([
    { tool: "get_my_limits", limits: { remaining: { per_order_tetri: 10_000 } } },
    { tool: "create_cart", cart: atLimit },
    { tool: "create_cart", cart: atLimit },
    { tool: "create_cart", cart: { id: "cart_x", shop_id: "shop_a", total_tetri: 1.5, fees_tetri: 0, items: [] } },
    { tool: "search_products", input: { query: "რძე" } },
    "plain text",
  ]));
  assert.deepEqual(c.offers.map((o) => [o.cart.id, o.fits, o.diff_tetri]), [["cart_c", true, 0]]);
});

test("without limits the offers still show, with no verdict on them", () => {
  const c = comparisonOf(turnWith([{ tool: "create_cart", cart: shopA }]));
  assert.equal(c.limit, undefined);
  assert.deepEqual(c.offers.map((o) => [o.cart.id, o.fits, o.diff_tetri]), [["cart_a", true, 0]]);
  assert.deepEqual(comparisonOf(turnWith([])).offers, []);
});
