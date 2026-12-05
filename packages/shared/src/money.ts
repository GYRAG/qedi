export function isTetri(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

export function formatGel(tetri: number): string {
  if (!Number.isSafeInteger(tetri)) throw new Error("Expected a safe integer in tetri");
  const amount = BigInt(Math.abs(tetri));
  const fraction = (amount % 100n).toString().padStart(2, "0");
  return `${tetri < 0 ? "-" : ""}${amount / 100n}.${fraction}₾`;
}
