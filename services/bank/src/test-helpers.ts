// Test fixtures: in-memory database, throwaway Ed25519 keys, a fake shop and a fake rail.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import {
  DELIVERY_REF, newId, publicKeyToB64u, sign,
  type Cart, type CartItem, type PaymentRequest, type Rule, type Signed,
} from "@qedi/shared/node";
import { MEMO_PATTERN } from "@qedi/seal";
import { createBank, type BankDeps } from "./bank";
import { openDb } from "./db";
import type { HoldResult, ShopClient } from "./ports";
import type { ChangeInput, ChangeResult, RailRecord } from "./rails/rail";

export const T0 = new Date("2026-12-05T10:00:00.000Z");
export const MIN = 60_000;
export const DAY = 86_400_000;

export const item = (category: CartItem["category"], unit_price_tetri: number, qty = 1): CartItem =>
  ({ product_id: "p_" + category, name: category, category, qty, unit_price_tetri });

export const baseRule = {
  customer_id: "cus_demo",
  funding: { kind: "tbc_saved_card", rec_id: "rec_test_0000123456", masked: "4111 •••• 1111" },
  period: { kind: "month", budget_tetri: 30_000 },
  categories: ["food", "pharmacy"],
  shops: ["shop_a", "shop_b"],
  over_limit: "decline",
} as const;

const CATALOG: Record<string, CartItem> = { milk: { ...item("food", 450), product_id: "milk", name: "რძე" } };

export function makeDeps(opts: Pick<BankDeps, "railTimeoutMs" | "savedCard" | "ruleModel" | "chain" | "shopFilter" | "explainDispute"> & { shopPublicKey?: () => KeyObject } = {}) {
  const shopKeys = generateKeyPairSync("ed25519");
  const agentKeys = generateKeyPairSync("ed25519");
  const bankKeys = generateKeyPairSync("ed25519");
  let clock = T0;

  const rail = {
    label: "simulator" as const,
    calls: 0,
    next: "held" as "held" | "declined" | "throw",
    gate: undefined as Promise<void> | undefined,
    records: new Map<string, RailRecord>(),     // what details() finds at the provider
    async details(tbc_pay_id: string) { return rail.records.get(tbc_pay_id); },
    change: "done" as "done" | "declined" | "throw",  // what TBC does with the next capture or cancel
    changes: [] as string[],                           // "capture:pay_…", one per call
    capture: (p: ChangeInput) => change("capture", p),
    cancel: (p: ChangeInput) => change("cancel", p),
    async executeHold(): Promise<HoldResult> {
      rail.calls++;
      await rail.gate;
      if (rail.next === "throw") throw new Error("response lost");
      return rail.next === "held" ? { outcome: "held", tbc_pay_id: "tbc_" + rail.calls } : { outcome: "declined" };
    },
  };

  // "throw" still does it at TBC (the answer is lost); "declined" does nothing.
  async function change(kind: "capture" | "cancel", p: ChangeInput): Promise<ChangeResult> {
    rail.changes.push(`${kind}:${p.payment_id}`);
    await rail.gate;
    if (rail.change === "declined") return { outcome: "declined", reason: "test_refusal" };
    const record: RailRecord = {
      tbc_pay_id: p.tbc_pay_id, payment_id: p.payment_id, status: kind === "capture" ? "succeeded" : "returned", currency: "GEL",
      amount_tetri: p.amount_tetri, captured_tetri: kind === "capture" ? p.amount_tetri : 0, returned_tetri: kind === "cancel" ? p.amount_tetri : 0,
      pre_auth: true, card_masked: undefined,
    };
    rail.records.set(p.tbc_pay_id, record);
    if (rail.change === "throw") throw new Error("response lost");
    return { outcome: "done", record };
  }

  const makeCart = (items: CartItem[], over: Partial<Cart> = {}): Signed<Cart> => {
    const cart: Cart = {
      id: newId("cart"), shop_id: "shop_a", items, fees_tetri: 0,
      total_tetri: items.reduce((sum, i) => sum + i.qty * i.unit_price_tetri, 0),
      currency: "GEL", delivery_ref: DELIVERY_REF, expires_at: new Date(clock.getTime() + 10 * MIN).toISOString(), ...over,
    };
    return sign("qedi/cart/v1", cart, cart.shop_id, shopKeys.privateKey);
  };

  const shops: ShopClient & { orders: string[] } = {
    orders: [],
    async searchProducts() { return [{ ...CATALOG.milk, price_tetri: 450, in_stock: true, description: "Fresh milk" }]; },
    async createCheckout(shop_id, items, delivery_ref) {
      return makeCart(items.map(i => ({ ...CATALOG[i.product_id], qty: i.qty })), { shop_id, delivery_ref });
    },
    async placeOrder(_shop, _cart, payment_id) { shops.orders.push(payment_id); },
  };

  const request = (cart: Signed<Cart>, over: Partial<PaymentRequest> = {}, signer = agentKeys.privateKey): Signed<PaymentRequest> =>
    sign("qedi/payment-request/v1", { cart, idempotency_key: randomUUID(), agent_id: "agent_demo", ts: clock.toISOString(), ...over }, "agent_demo", signer);

  const deps: BankDeps = {
    db: openDb(":memory:"), rail, shops, bankPrivateKey: bankKeys.privateKey,
    shopPublicKey: opts.shopPublicKey ?? (() => shopKeys.publicKey), now: () => clock, railTimeoutMs: opts.railTimeoutMs,
    savedCard: opts.savedCard, ruleModel: opts.ruleModel, chain: opts.chain, shopFilter: opts.shopFilter, explainDispute: opts.explainDispute,
  };
  return {
    deps, rail, shops, makeCart, request,
    agentPublicKey: publicKeyToB64u(agentKeys.publicKey),
    keys: { shop: shopKeys, agent: agentKeys, bank: bankKeys },
    setNow: (d: Date) => { clock = d; },
  };
}

// A bank with one active rule and key.
export function setup(opts: Parameters<typeof makeDeps>[0] & { rule?: Partial<Record<keyof Rule, unknown>> } = {}) {
  const k = makeDeps(opts);
  const bank = createBank(k.deps);
  const { key_id, secret } = bank.createRule({ rule: { ...baseRule, ...opts.rule }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  return { ...k, bank, key_id, secret, pay: (r: Signed<PaymentRequest>) => bank.requestPayment(key_id, r) };
}

// MOCK: a chain in memory. Real: Solana devnet (@qedi/seal/devnet).
export function fakeChain() {
  const txs = new Map<string, { memo: string; finalized: boolean }>();
  return {
    txs, failNext: false,
    async write(memo: string) {
      if (this.failNext) { this.failNext = false; throw new Error("devnet unreachable"); }
      assert.match(memo, MEMO_PATTERN);
      const tx = `tx_${txs.size + 1}`;
      txs.set(tx, { memo, finalized: false });
      return tx;
    },
    async read(tx: string) { return txs.get(tx); },
  };
}

