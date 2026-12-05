export const ID_PREFIXES = ["rule", "key", "agent", "cart", "pay", "appr", "rcpt", "disp", "evt"] as const;

export function newId(prefix: typeof ID_PREFIXES[number]): string {
  return `${prefix}_${globalThis.crypto.randomUUID()}`;
}
