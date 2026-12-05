// FIXTURE wiring for the demo and the acceptance tests: one simulator, one SQLite database,
// the fixture shop, the fixture authorization core and the real engine and TBC adapter.
// Real: the bank service (owner B) builds the engine once at startup:
//   const engine = new PaymentEngine(db, createProvider(), core); engine.recover(); await engine.reconcileAll();
import { DatabaseSync } from "node:sqlite";
import { MOCK_SAVED_CARD, startMockTbc } from "../mock-tbc.mts";
import type { MockTbcOptions } from "../mock-tbc.mts";
import { PaymentEngine } from "../payment-engine.mts";
import { FixtureCore } from "./fixture-core.mts";
import { FixtureShop } from "./fixture-shop.mts";

export const DEMO_CUSTOMER = "cus_demo";
export const DEMO_ADDRESS = "addr_demo_home";

export interface WorldOptions {
  file?: string;                      // SQLite file; default in-memory
  per_order_max_tetri?: number;
  total_budget_tetri?: number;
  over_limit?: "ask" | "decline";
  sim?: MockTbcOptions;
  now?: () => Date;
}

export async function createWorld(options: WorldOptions = {}) {
  const now = options.now ?? (() => new Date());
  const mock = await startMockTbc(options.sim ?? {});
  const db = new DatabaseSync(options.file ?? ":memory:");
  const shop = new FixtureShop(now);
  const core = new FixtureCore(db, { [shop.id]: shop.publicKey }, now);
  const engine = new PaymentEngine(db, mock.provider, core, { now });
  const rule = core.createRule({
    customer_id: DEMO_CUSTOMER, per_order_max_tetri: options.per_order_max_tetri ?? 10_000,
    ...(options.total_budget_tetri === undefined ? {} : { total_budget_tetri: options.total_budget_tetri }),
    over_limit: options.over_limit ?? "decline", shops: [shop.id], delivery_ref: DEMO_ADDRESS,
    funding: { rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
  });
  return {
    ...rule, db, shop, core, engine, sim: mock.sim, provider: mock.provider, url: mock.url,
    close: async () => { try { db.close(); } catch { /* already closed */ } await mock.close(); },
  };
}

/** The demo basket: 2400 + 3200 + 2 x 2000 = 9600 tetri of goods. */
export const DEMO_BASKET = [
  { product_id: "rice-5kg", qty: 1 }, { product_id: "olive-oil-1l", qty: 1 }, { product_id: "coffee-500g", qty: 2 },
];
