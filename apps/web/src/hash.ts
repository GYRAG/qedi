// Hashes a grant the way AGENTS.md §5 defines it, in the browser: sha256Hex(canonical(value)).
// canonical() comes from packages/shared, so the bank and this app serialise a grant identically;
// SHA-256 comes from WebCrypto, because shared's sha256Hex uses node:crypto.

import { canonical } from "@qedi/shared";

export async function grantHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonical(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
