// The agent's offers side by side, against the limit the bank will check. Pure functions over the agent's
// reported steps: the limits it received (get_my_limits), the signed carts it got (create_cart) and the cart
// it asked the bank to pay (pay_for_cart). Nothing here is parsed from the agent's prose, and nothing decides a
// payment: the bank does that. This only explains, in the bank's own numbers, which offers fit.

import type { Cart } from "@qedi/shared";
import type { ChatTurn } from "./chat";

export type Binding = { kind: "per_order" } | { kind: "total" } | { kind: "period"; period: "week" | "month" } | { kind: "task" };

export interface ActiveLimit {
  /** The most one order can cost now: the smallest of the per-order cap, what's left of the budgets and the task cap. */
  limit_tetri: number;
  binding: Binding;
  /** What's left of the period or total budget, when another limit binds and this one is worth showing too. */
  budget_left_tetri?: number;
}

export interface Offer {
  cart: Cart;
  basket_tetri: number;   // the items, without delivery
  fits: boolean;          // total ≤ limit
  diff_tetri: number;     // left under the limit when it fits, over the limit when it doesn't
  chosen: boolean;        // the cart the agent asked the bank to pay
}

export interface Comparison {
  limit?: ActiveLimit;
  offers: Offer[];        // cheapest first
}

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const record = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);

/** A cart as the bank signed it, if the step data really is one. */
function cartOf(v: unknown): Cart | undefined {
  const c = record(v);
  if (!c || typeof c.id !== "string" || typeof c.shop_id !== "string" || !isInt(c.total_tetri) || !isInt(c.fees_tetri) || !Array.isArray(c.items)) return undefined;
  const items = c.items.map(record);
  if (items.some((i) => !i || !isInt(i.qty) || !isInt(i.unit_price_tetri))) return undefined;
  return c as unknown as Cart;
}

/** The active limit from get_my_limits' answer: { remaining: { per_order_tetri?, period_tetri?, period_kind?, total_tetri? }, task? }. */
export function activeLimit(limits: unknown): ActiveLimit | undefined {
  const r = record(record(limits)?.remaining) ?? {};
  const task = record(record(limits)?.task);
  const period = r.period_kind === "week" ? "week" : "month";
  const candidates: [unknown, Binding][] = [
    [r.per_order_tetri, { kind: "per_order" }],
    [r.period_tetri, { kind: "period", period }],
    [r.total_tetri, { kind: "total" }],
    [task?.remaining_tetri, { kind: "task" }],
  ];
  const known = candidates.filter((c): c is [number, Binding] => isInt(c[0]));
  if (!known.length) return undefined;
  // The smallest binds; on a tie the earlier (per-order first) names it.
  const [limit_tetri, binding] = known.reduce((a, b) => (b[0] < a[0] ? b : a));
  const budget = isInt(r.period_tetri) ? r.period_tetri : isInt(r.total_tetri) ? r.total_tetri : undefined;
  return { limit_tetri, binding, ...(budget !== undefined && binding.kind !== "total" && binding.kind !== "period" ? { budget_left_tetri: budget } : {}) };
}

/** The comparison for one chat turn; no offers until the agent has at least one cart. */
export function comparisonOf(turn: ChatTurn): Comparison {
  let limits: unknown;
  let chosen: string | undefined;
  const carts = new Map<string, Cart>();
  for (const item of turn.items) {
    if (item.kind !== "step") continue;
    const data = record(item.data);
    if (!data) continue;
    if (data.tool === "get_my_limits" && data.limits !== undefined) limits = data.limits;
    if (data.tool === "create_cart") {
      const cart = cartOf(data.cart);
      if (cart) carts.set(cart.id, cart);
    }
    if (data.tool === "pay_for_cart") {
      const id = record(data.input)?.cart_id;
      if (typeof id === "string") chosen = id;
    }
  }
  const limit = activeLimit(limits);
  const offers = [...carts.values()]
    .map((cart): Offer => {
      const fits = limit ? cart.total_tetri <= limit.limit_tetri : true;
      return {
        cart,
        basket_tetri: cart.items.reduce((sum, i) => sum + i.qty * i.unit_price_tetri, 0),
        fits,
        diff_tetri: limit ? Math.abs(limit.limit_tetri - cart.total_tetri) : 0,
        chosen: cart.id === chosen,
      };
    })
    .sort((a, b) => a.cart.total_tetri - b.cart.total_tetri);
  return { ...(limit ? { limit } : {}), offers };
}
