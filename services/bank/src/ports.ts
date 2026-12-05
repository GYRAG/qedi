import { randomUUID } from "node:crypto";
import type { Cart, Category, Product, Rule, Signed } from "@qedi/shared";
import type { ChangeInput, ChangeResult, RailRecord } from "./rails/rail";

export class BankError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export type HoldResult = { outcome: "held"; tbc_pay_id: string } | { outcome: "declined" };

// The payment rail. A throw or a timeout means the outcome is unknown: the bank keeps the
// reservation and never retries on its own.
export interface Rail {
  label: "TBC" | "simulator";
  executeHold(p: { payment_id: string; amount_tetri: number; funding: Rule["funding"] }): Promise<HoldResult>;
  /** The provider's own record for one of its payment ids; undefined when it has none. Throws when it can't be read. */
  details(tbc_pay_id: string): Promise<RailRecord | undefined>;
  /** Capture a hold. "declined": it definitely didn't happen. A throw: unknown. */
  capture(p: ChangeInput): Promise<ChangeResult>;
  /** Release a hold (the full amount) or refund a capture. Same answers as capture. */
  cancel(p: ChangeInput): Promise<ChangeResult>;
}

export interface ShopClient {
  searchProducts(shop_id: string, query: string, category?: Category): Promise<Product[]>;
  createCheckout(shop_id: string, items: { product_id: string; qty: number }[], delivery_ref: string): Promise<Signed<Cart>>;
  placeOrder(shop_id: string, cart_id: string, payment_id: string): Promise<void>;
}

// MOCK: in-process rail for tests that run without the simulator. Real: createRail() in src/rails/, used by index.ts.
export const mockRail: Rail = {
  label: "simulator",
  async executeHold() {
    return { outcome: "held", tbc_pay_id: "sim_" + randomUUID() };
  },
  async details() {
    return undefined;
  },
  async capture(p) {
    return { outcome: "done", record: mockRecord(p, "succeeded") };
  },
  async cancel(p) {
    return { outcome: "done", record: mockRecord(p, "returned") };
  },
};

function mockRecord(p: ChangeInput, status: "succeeded" | "returned"): RailRecord {
  return {
    tbc_pay_id: p.tbc_pay_id, payment_id: p.payment_id, status, currency: "GEL", amount_tetri: p.amount_tetri,
    captured_tetri: status === "succeeded" ? p.amount_tetri : 0, returned_tetri: status === "returned" ? p.amount_tetri : 0,
    pre_auth: true, card_masked: undefined,
  };
}
