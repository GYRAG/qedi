import type { AccountRequest, AccountRecord } from "./accounts/simulator";
import { randomUUID } from "node:crypto";
import type { Cart, Category, Product, Rule, Signed } from "@qedi/shared";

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
  executeAccount?(p: AccountRequest): Promise<AccountRecord>;
  inspectAccount?(p: AccountRequest): Promise<AccountRecord>;
  executeHold(p: { payment_id: string; amount_tetri: number; funding: Rule["funding"] }): Promise<HoldResult>;
}

export interface ShopClient {
  searchProducts(shop_id: string, query: string, category?: Category): Promise<Product[]>;
  createCheckout(shop_id: string, items: { product_id: string; qty: number }[], delivery_ref: string): Promise<Signed<Cart>>;
  placeOrder(shop_id: string, cart_id: string, payment_id: string): Promise<void>;
}

// MOCK: in-process rail until the TBC adapter in src/rails/ lands. Real: the rails adapter calling TBC Checkout or the mock TBC on :4300.
export const mockRail: Rail = {
  label: "simulator",
  async executeHold() {
    return { outcome: "held", tbc_pay_id: "sim_" + randomUUID() };
  },
};
