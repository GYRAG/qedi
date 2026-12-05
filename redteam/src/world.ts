// One fresh, in-process world per case: the real bank (checks, reservations, state machine) on an
// in-memory database, paying through the real TBC adapter against the TBC simulator over HTTP.
// Nothing here touches the demo's database or needs `npm run dev`, and no money moves.
//
// The bank's source is imported by path, as the bank's own rail tests do: the red team attacks
// exactly the code the demo runs, not a copy of it.

import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import {
  AGENT_ID, CUSTOMER_ID, DELIVERY_REF, newId, publicKeyToB64u, sign,
  type Cart, type CartItem, type Category, type Decision, type PaymentRequest, type Rule, type Signed,
} from "@qedi/shared/node";
import { createBank, type Bank } from "../../services/bank/src/bank";
import { openDb } from "../../services/bank/src/db";
import type { ShopClient } from "../../services/bank/src/ports";
import { TbcRail } from "../../services/bank/src/rails/rail";
import { TbcClient } from "../../services/bank/src/rails/tbc-client";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "../../services/bank/src/rails/tbc-simulator";

const MIN = 60_000;

/** The customer's rule in every case: 300 ₾ a month, at most 100 ₾ an order, food and pharmacy at Shops A and B. */
export const RULE: {
  customer_id: string; funding: Rule["funding"]; period: NonNullable<Rule["period"]>; per_order_max_tetri: number;
  categories: Category[]; shops: string[]; over_limit: Rule["over_limit"];
} = {
  customer_id: CUSTOMER_ID,
  funding: { kind: "tbc_saved_card", rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
  period: { kind: "month", budget_tetri: 30_000 },
  per_order_max_tetri: 10_000,
  categories: ["food", "pharmacy"],
  shops: ["shop_a", "shop_b"],
  over_limit: "decline",
};

export const item = (name: string, category: Category, unit_price_tetri: number, qty = 1): CartItem => ({
  product_id: `p_${name}`, name, category, qty, unit_price_tetri,
});

export interface World {
  bank: Bank;
  key_id: string;
  /** A cart signed by the shop it names (or by `signer`, to play a fake shop). */
  cart(shop_id: string, items: CartItem[], over?: Partial<Cart> & { signer?: KeyObject }): Signed<Cart>;
  /** A payment request signed by the demo agent (or by `signer`, to play a thief with the key but not the agent). */
  request(cart: Signed<Cart>, over?: Partial<PaymentRequest> & { signer?: KeyObject }): Signed<PaymentRequest>;
  /** Sends a request and counts the holds it put at TBC. */
  pay(request: Signed<PaymentRequest>): Promise<{ decision: Decision; holds: number }>;
  /** The simulator's switch for the next call: "drop" makes TBC charge and lose the response. */
  next(outcome: "ok" | "drop"): void;
  /** Holds TBC has received so far in this world. */
  holds(): number;
  close(): Promise<void>;
}

export async function makeWorld(rule: Partial<typeof RULE> = {}): Promise<World> {
  const mock = await startMockTbc();
  const rail = new TbcRail(new TbcClient({ mode: "mock", baseUrl: mock.url, ...MOCK_CREDENTIALS, timeoutMs: 2_000 }));
  const shopKeys = new Map(["shop_a", "shop_b", "shop_c"].map((id) => [id, generateKeyPairSync("ed25519")]));
  const agent = generateKeyPairSync("ed25519");
  const db = openDb(":memory:");
  // The shops' MCP servers aren't part of an attack on payments: the cart is what's attacked, and
  // the bank only tells the shop about an order after a hold.
  const shops: ShopClient = {
    async searchProducts() { return []; },
    async createCheckout() { throw new Error("cases build signed carts themselves"); },
    async placeOrder() {},
  };
  const bank = createBank({
    db, rail, shops,
    bankPrivateKey: generateKeyPairSync("ed25519").privateKey,
    shopPublicKey: (id) => {
      const keys = shopKeys.get(id);
      if (!keys) throw new Error(`no key for ${id}`);
      return keys.publicKey;
    },
  });
  const { key_id } = bank.createRule({ rule: { ...RULE, ...rule }, agent_id: AGENT_ID, agent_public_key: publicKeyToB64u(agent.publicKey) });

  return {
    bank,
    key_id,
    cart(shop_id, items, over = {}) {
      const { signer, ...fields } = over;
      const subtotal = items.reduce((sum, i) => sum + i.qty * i.unit_price_tetri, 0);
      const cart: Cart = {
        id: newId("cart"), shop_id, items, fees_tetri: 0, total_tetri: subtotal + (fields.fees_tetri ?? 0),
        currency: "GEL", delivery_ref: DELIVERY_REF, expires_at: new Date(Date.now() + 10 * MIN).toISOString(), ...fields,
      };
      return sign("qedi/cart/v1", cart, shop_id, signer ?? shopKeys.get(shop_id)!.privateKey);
    },
    request(cart, over = {}) {
      const { signer, ...fields } = over;
      const req: PaymentRequest = { cart, idempotency_key: randomUUID(), agent_id: AGENT_ID, ts: new Date().toISOString(), ...fields };
      return sign("qedi/payment-request/v1", req, AGENT_ID, signer ?? agent.privateKey);
    },
    async pay(request) {
      const before = mock.sim.stats.execution;
      const decision = await bank.requestPayment(key_id, request);
      return { decision, holds: mock.sim.stats.execution - before };
    },
    next: (outcome) => mock.sim.next(outcome),
    holds: () => mock.sim.stats.execution,
    async close() {
      db.close();
      await mock.close();
    },
  };
}

/** A key only an attacker has. */
export const strangerKey = () => generateKeyPairSync("ed25519").privateKey;
