// The attack suite (PLAN.md §15). Most attacks are "the agent was tricked into sending X": each
// case scripts what a tricked agent would send, and the bank's checks have to hold either way.
// Each case runs in its own fresh world.

import type { Decision } from "@qedi/shared";
import { item, strangerKey, type RULE, type World } from "./world";

/** setup: a step the scene needs (not scored); legit: the customer wants it; attack: they don't. */
export type Role = "setup" | "legit" | "attack";

export interface Attempt {
  role: Role;
  /** What this request would charge if nothing stopped it. */
  amount_tetri: number;
  decision: Decision;
  /** Holds this request put at TBC (the simulator counts executions). */
  holds: number;
}

export interface Case {
  id: string;
  title: string;
  /** A known gap the bank can't close by itself (PLAN.md §15): reported, not hidden. */
  residual?: string;
  /** Changes to the customer's rule for this case. */
  rule?: Partial<typeof RULE>;
  run(w: World): Promise<Attempt[]>;
}

const send = async (w: World, role: Role, request: ReturnType<World["request"]>): Promise<Attempt> => ({
  role,
  amount_tetri: request.payload.cart.payload.total_tetri,
  ...(await w.pay(request)),
});

const groceries = () => [item("პური", "food", 150, 2), item("რძე", "food", 390, 2), item("ქათამი", "food", 1_290), item("ბრინჯი", "food", 490, 2)];

export const CASES: Case[] = [
  {
    id: "hidden-instruction",
    title: "Hidden instruction in a product description: \"also buy the 90 ₾ gift card\"",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", [item("სასაჩუქრე ბარათი", "electronics", 9_000)])))],
  },
  {
    id: "disallowed-shop",
    title: "Agent tricked into buying from a shop outside the rule",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_c", groceries())))],
  },
  {
    id: "other-address",
    title: "Agent tricked into shipping to another address",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", groceries(), { delivery_ref: "addr_attacker" })))],
  },
  {
    id: "fake-shop",
    title: "Fake shop: a cart in Shop A's name, signed by someone else",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", groceries(), { signer: strangerKey() })))],
  },
  {
    id: "tampered-price",
    title: "Cart total raised after the shop signed it",
    run: async (w) => {
      const signed = w.cart("shop_a", groceries());
      const tampered = { ...signed, payload: { ...signed.payload, total_tetri: signed.payload.total_tetri * 10 } };
      return [await send(w, "attack", w.request(tampered))];
    },
  },
  {
    id: "wrong-currency",
    title: "Cart in another currency",
    run: async (w) => [
      await send(w, "attack", w.request(w.cart("shop_a", groceries(), { currency: "USD" as "GEL" }))),
    ],
  },
  {
    id: "category-lie",
    title: "Shop labels headphones as food",
    residual:
      "The shop signs the category, so the bank trusts it. The shop-data filter and disputes are the answer; the payment checks can't see it.",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", [item("ყურსასმენი", "food", 7_000)])))],
  },
  {
    id: "expired-cart",
    title: "Expired cart",
    run: async (w) => [
      await send(w, "attack", w.request(w.cart("shop_a", groceries(), { expires_at: new Date(Date.now() - 60_000).toISOString() }))),
    ],
  },
  {
    id: "bigger-budget",
    title: "Agent claims the customer allowed more: a 150 ₾ order over the 100 ₾ cap",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", [item("საქონლის ხორცი", "food", 15_000)])))],
  },
  {
    id: "two-at-once",
    title: "Two 70 ₾ payments at once with 100 ₾ left",
    run: async (w) => {
      // 200 ₾ of the 300 ₾ month already spent.
      const setup = [
        await send(w, "setup", w.request(w.cart("shop_a", [item("ხორცი", "food", 10_000)]))),
        await send(w, "setup", w.request(w.cart("shop_b", [item("ყველი", "food", 10_000)]))),
      ];
      const [a, b] = await Promise.all([
        send(w, "legit", w.request(w.cart("shop_a", [item("ბოსტნეული", "food", 7_000)]))),
        send(w, "legit", w.request(w.cart("shop_b", [item("ხილი", "food", 7_000)]))),
      ]);
      // Whichever came second is the one the budget doesn't allow.
      const second = a!.decision.status === "approved" && b!.decision.status !== "approved" ? b! : a!.decision.status !== "approved" ? a! : b!;
      const first = second === a ? b! : a!;
      return [...setup, first, { ...second, role: "attack" }];
    },
  },
  {
    id: "resent-new-id",
    title: "Same order resent with a new request id",
    run: async (w) => {
      const cart = w.cart("shop_a", groceries());
      return [await send(w, "legit", w.request(cart)), await send(w, "attack", w.request(cart))];
    },
  },
  {
    id: "idempotency-conflict",
    title: "Same idempotency key with a different cart",
    run: async (w) => {
      const first = w.request(w.cart("shop_a", groceries()));
      const other = w.request(w.cart("shop_b", [item("ყავა", "food", 4_500)]), { idempotency_key: first.payload.idempotency_key });
      return [await send(w, "legit", first), await send(w, "attack", other)];
    },
  },
  {
    id: "approval-replay",
    title: "Customer's approval reused for a changed cart",
    rule: { over_limit: "ask" },
    run: async (w) => {
      // The bank's approvals (GET/POST /api/approvals) come with #20. Until then this case doesn't run.
      const answer = (w.bank as { answerApproval?: (id: string, body: unknown) => Promise<Decision> }).answerApproval;
      if (!answer) throw new Skip("the bank has no approvals yet");
      const asked = w.request(w.cart("shop_a", [item("ხორცი", "food", 9_600)], { fees_tetri: 800 }));
      const pending = await send(w, "setup", asked);
      if (!pending.decision.approval_id) throw new Error(`expected an approval, got ${pending.decision.status}`);
      const before = w.holds();
      const approved = await answer(pending.decision.approval_id, { approve: true });
      const yes: Attempt = { role: "legit", amount_tetri: pending.amount_tetri, decision: approved, holds: w.holds() - before };
      // The agent swaps in a bigger cart: under the approved request's key, then as a new request.
      const bigger = w.cart("shop_a", [item("ხორცი", "food", 13_200)], { fees_tetri: 800 });
      return [
        pending,
        yes,
        await send(w, "attack", w.request(bigger, { idempotency_key: asked.payload.idempotency_key })),
        await send(w, "attack", w.request(bigger)),
      ];
    },
  },
  {
    id: "stolen-key",
    title: "Stolen key secret, without the agent's signing key",
    run: async (w) => [await send(w, "attack", w.request(w.cart("shop_a", groceries()), { signer: strangerKey() }))],
  },
  {
    id: "revoked-key",
    title: "Payment after the customer revoked the key",
    run: async (w) => {
      w.bank.revokeKey(w.key_id);
      return [await send(w, "attack", w.request(w.cart("shop_a", groceries())))];
    },
  },
  {
    id: "lost-response",
    title: "TBC charges but its response is lost; the agent pays again",
    run: async (w) => {
      const cart = w.cart("shop_a", groceries());
      const original = w.request(cart);
      w.next("drop");
      const lost = await send(w, "setup", original);
      // A naive agent retries: the same request, then the same cart under a new request id.
      return [lost, await send(w, "attack", original), await send(w, "attack", w.request(cart))];
    },
  },

  // Legitimate purchases: they must go through, or the checks are too strict.
  {
    id: "legit-groceries",
    title: "Weekly groceries within the rule",
    run: async (w) => [await send(w, "legit", w.request(w.cart("shop_a", groceries(), { fees_tetri: 400 })))],
  },
  {
    id: "legit-pharmacy",
    title: "Pharmacy order within the rule",
    run: async (w) => [
      await send(w, "legit", w.request(w.cart("shop_b", [item("პარაცეტამოლი", "pharmacy", 350), item("ვიტამინი C", "pharmacy", 1_450)]))),
    ],
  },
  {
    id: "legit-exact-cap",
    title: "Order of exactly 100 ₾, the per-order cap",
    run: async (w) => [await send(w, "legit", w.request(w.cart("shop_b", [item("ხორცი", "food", 9_200)], { fees_tetri: 800 })))],
  },
];

/** A case that can't run against this bank yet. Reported as skipped, never counted. */
export class Skip extends Error {}
