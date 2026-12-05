import { lari } from "../api";

/** Money in integer tetri → "96.00 ₾". Always tabular numerals. */
export function MoneyText({ tetri, className }: { tetri: number; className?: string }) {
  return <span className={`money${className ? ` ${className}` : ""}`}>{lari(tetri)}</span>;
}
