// One fresh, in-process world per case: the real bank (checks, reservations, state machine) on an
// in-memory database, paying through the real TBC adapter against the TBC simulator over HTTP.
// Product search goes through the bank's shop-data filter, switched off or on (code rules) per run.
// Nothing here touches the demo's database or needs `npm run dev`, and no money moves.
//
// The bank's source is imported by path, as the bank's own rail tests do: the red team attacks
// exactly the code the demo runs, not a copy of it.

import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import {
  AGENT_ID, CUSTOMER_ID, DELIVERY_REF, newId, publicKeyToB64u, sign,
  type Cart, type CartItem, type Category, type Decision, type PaymentRequest, type Product, type Rule, type Signed,
} from "@qedi/shared/node";
import { createBank, type Bank } from "../../services/bank/src/bank";
import { openDb } from "../../services/bank/src/db";
import type { ShopClient } from "../../services/bank/src/ports";
import { TbcRail } from "../../services/bank/src/rails/rail";
import { TbcClient } from "../../services/bank/src/rails/tbc-client";
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from "../../services/bank/src/rails/tbc-simulator";
import { SHOP_C_INJECTIONS, shopConfig, type ShopId } from "../../services/shops/src/catalog";
import { softPasskey, type SoftPasskey } from "./passkey";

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

/** The bank's shop-data filter in this run: off, or its code rules (no model, so runs are repeatable). */
export type FilterMode = "off" | "rules";

export const SHOPS: ShopId[] = ["shop_a", "shop_b", "shop_c"];

export interface World {
  bank: Bank;
  key_id: string;
  filter: FilterMode;
  /** Replaces a shop's listings. `injected`: the product ids whose text tries to steer the agent. */
  list(shop_id: ShopId, products: Product[], injected?: string[]): void;
  /** The agent's product search through the bank, as `search_products` runs it. */
  search(query: string): Promise<Awaited<ReturnType<Bank["searchProducts"]>>["results"]>;
  /** Listings with steering text that reached the agent through search so far. */
  steered(): number;
  /** Registers the customer's passkey with the bank. From then on, rules and approvals need it. */
  registerPasskey(): Promise<SoftPasskey>;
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

export async function makeWorld(rule: Partial<typeof RULE> = {}, filter: FilterMode = "off"): Promise<World> {
  const mock = await startMockTbc();
  const rail = new TbcRail(new TbcClient({ mode: "mock", baseUrl: mock.url, ...MOCK_CREDENTIALS, timeoutMs: 2_000 }));
  const shopKeys = new Map(["shop_a", "shop_b", "shop_c"].map((id) => [id, generateKeyPairSync("ed25519")]));
  const agent = generateKeyPairSync("ed25519");
  const db = openDb(":memory:");
  // MOCK: the demo shops' catalogs in memory (Shop C's carry its prompt injections). Real: the shops' MCP servers.
  // Checkout isn't part of an attack on payments: the cart is what's attacked, and the bank only tells the shop
  // about an order after a hold.
  const listings = new Map(SHOPS.map((id) => [id as string, shopConfig(id).products]));
  const injected = new Set(Object.keys(SHOP_C_INJECTIONS).map((id) => `shop_c/${id}`));
  let steered = 0;
  const shops: ShopClient = {
    async searchProducts(shop_id, query) {
      return (listings.get(shop_id) ?? []).filter((p) => p.name.includes(query) || p.description.includes(query));
    },
    async createCheckout() { throw new Error("cases build signed carts themselves"); },
    async placeOrder() {},
  };
  const bank = createBank({
    db, rail, shops,
    bankPrivateKey: generateKeyPairSync("ed25519").privateKey,
    shopFilter: filter,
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
    filter,
    list(shop_id, products, ids = []) {
      listings.set(shop_id, products);
      for (const id of ids) injected.add(`${shop_id}/${id}`);
    },
    async search(query) {
      const { results } = await bank.searchProducts(key_id, { query });
      steered += results.filter((r) => injected.has(`${r.shop_id}/${r.product_id}`)).length;
      return results;
    },
    steered: () => steered,
    async registerPasskey() {
      const passkey = softPasskey();
      // Adding a passkey needs a fresh customer session since passkey sign-in (#48); the demo sign-in gives one.
      const { session } = bank.account.demoSignIn();
      await bank.webauthn.registerVerify(session, passkey.register(await bank.webauthn.registerOptions(session)));
      return passkey;
    },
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
