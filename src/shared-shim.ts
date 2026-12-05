// TEMP: stand-in for packages/shared until B's scaffold PR lands.
// Mirrors AGENTS.md §5 exactly (canonical, sha256Hex, sign/verify with domains, newId, ports, types).
// When packages/shared exists, delete this file and import from "@qedi/shared" instead.
import { createHash, generateKeyPairSync, randomUUID, sign as edSign, verify as edVerify, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Tetri = number;
export type Domain = "qedi/cart/v1" | "qedi/payment-request/v1" | "qedi/receipt/v1" | "qedi/delivery/v1";
export interface Signed<T> { domain: Domain; payload: T; signer: string; sig: string }
export type Category = "food" | "pharmacy" | "household" | "electronics" | "other";

export interface Product {
  product_id: string; name: string; category: Category;
  price_tetri: Tetri; in_stock: boolean;
  description: string;
}
export interface CartItem { product_id: string; name: string; category: Category; qty: number; unit_price_tetri: Tetri }
export interface Cart {
  id: string; shop_id: string; items: CartItem[];
  fees_tetri: Tetri; total_tetri: Tetri; currency: "GEL";
  delivery_ref: string; expires_at: string;
}
export interface DeliveryEvent {
  payment_id: string; shop_id: string;
  kind: "delivered" | "failed" | "wrong_item";
  at: string; note?: string;
}

export const PORTS = { web: 5173, bank: 4000, shop_a: 4101, shop_b: 4102, shop_c: 4103, agent: 4200, mockTbc: 4300 } as const;
export const BANK_URL = `http://localhost:${PORTS.bank}`;

const DOMAINS: Domain[] = ["qedi/cart/v1", "qedi/payment-request/v1", "qedi/receipt/v1", "qedi/delivery/v1"];

/** Keys sorted recursively, no whitespace, undefined dropped. */
export function canonical(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}
function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = sortDeep(x);
    }
    return out;
  }
  return v;
}
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
export const newId = (prefix: string) => `${prefix}_${randomUUID()}`;

interface KeyPair { id: string; privateKey: KeyObject; publicKey: KeyObject; publicKeyB64u: string }
const keyCache = new Map<string, KeyPair>();

/** Reads .keys/<id>.json ({ privateKeyPem }) if present; otherwise an in-memory dev key (logged once). */
export function loadKeys(id: string): KeyPair {
  const cached = keyCache.get(id);
  if (cached) return cached;
  const file = join(process.cwd(), "..", "..", ".keys", `${id}.json`);
  let privateKey: KeyObject;
  // Hosted (Vercel): the shop's signing key comes from SHOP_PRIVATE_KEY_PEM, so every instance signs with the same key.
  const envPem = process.env.SHOP_PRIVATE_KEY_PEM?.replace(/\\n/g, "\n");
  if (envPem) {
    privateKey = createPrivateKey(envPem);
  } else if (existsSync(file)) {
    privateKey = createPrivateKey(JSON.parse(readFileSync(file, "utf8")).privateKeyPem);
  } else {
    // MOCK: ephemeral dev key. Real: keypair from `npm run keys` in .keys/.
    privateKey = generateKeyPairSync("ed25519").privateKey;
    console.warn(`[shim] no .keys/${id}.json, using an ephemeral key for ${id}`);
  }
  const publicKey = createPublicKey(privateKey);
  const raw = publicKey.export({ format: "jwk" }).x as string; // base64url raw 32 bytes
  const kp = { id, privateKey, publicKey, publicKeyB64u: raw };
  keyCache.set(id, kp);
  return kp;
}

export function sign<T>(domain: Domain, payload: T, signer: string): Signed<T> {
  const { privateKey } = loadKeys(signer);
  const sig = edSign(null, Buffer.from(canonical({ domain, payload })), privateKey).toString("base64url");
  return { domain, payload, signer, sig };
}

export function verify<T>(signed: Signed<T>, publicKeyB64u: string): boolean {
  if (!DOMAINS.includes(signed.domain)) return false;
  const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKeyB64u }, format: "jwk" });
  return edVerify(null, Buffer.from(canonical({ domain: signed.domain, payload: signed.payload })), publicKey, Buffer.from(signed.sig, "base64url"));
}
