// FIXTURE: stand-in for packages/shared (owner B), which is not on main yet.
// Supplies: canonical(), sha256Hex(), newId(), sign(), verify() and the Cart types, written
// to the conventions in AGENTS.md section 5. Real: import all of these from packages/shared
// and delete this file. Only the fixtures and the demo import it; the engine does not.
import { createHash, randomUUID, sign as edSign, verify as edVerify } from "node:crypto";
import type { KeyObject } from "node:crypto";

export type Tetri = number;
export type Category = "food" | "pharmacy" | "household" | "electronics" | "other";
export type Domain = "qedi/cart/v1" | "qedi/payment-request/v1" | "qedi/receipt/v1" | "qedi/delivery/v1";
export interface Signed<T> { domain: Domain; payload: T; signer: string; sig: string }

export interface CartItem {
  product_id: string; name: string; category: Category;
  qty: number; unit_price_tetri: Tetri;
}
export interface Cart {
  id: string; shop_id: string; items: CartItem[];
  fees_tetri: Tetri; total_tetri: Tetri; currency: "GEL";
  delivery_ref: string; expires_at: string;
}

/** Keys sorted recursively, no whitespace, undefined dropped. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonical(item === undefined ? null : item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
export const hashOf = (value: unknown): string => sha256Hex(canonical(value));
export const newId = (prefix: string): string => `${prefix}_${randomUUID()}`;

export function sign<T>(domain: Domain, payload: T, signer: string, privateKey: KeyObject): Signed<T> {
  const sig = edSign(null, Buffer.from(canonical({ domain, payload }), "utf8"), privateKey).toString("base64url");
  return { domain, payload, signer, sig };
}

export function verify<T>(signed: Signed<T>, expected: Domain, publicKey: KeyObject): boolean {
  try {
    return signed.domain === expected
      && edVerify(null, Buffer.from(canonical({ domain: signed.domain, payload: signed.payload }), "utf8"),
        publicKey, Buffer.from(signed.sig, "base64url"));
  } catch {
    return false;
  }
}
