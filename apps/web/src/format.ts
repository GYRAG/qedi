// Display formatting only. Money stays in integer tetri everywhere; this turns it into text.

import { formatGel, type Tetri } from "@qedi/shared";

const NBSP = "\u00a0";

/**
 * 10400 → "104 ₾", 4250 → "42.50 ₾", 5 → "0.05 ₾". Built on shared's formatGel (AGENTS.md: use the
 * shared money helpers), with the design system's spacing: whole lari drop ".00" and ₾ stays
 * beside its amount.
 */
export function gel(tetri: Tetri): string {
  const text = formatGel(tetri); // "104.00₾", throws unless tetri is a safe integer
  return `${text.slice(0, -1).replace(/\.00$/, "")}${NBSP}₾`;
}

/** 10400 → "104.00 ₾": always two decimals, for amounts compared in a column or named in a confirmation. */
export function gelExact(tetri: Tetri): string {
  return `${formatGel(tetri).slice(0, -1)}${NBSP}₾`;
}

/** Splits gel()'s text into the number and the currency sign, for amounts set large. */
export function gelParts(tetri: Tetri): { number: string; sign: string } {
  const text = gel(tetri);
  return { number: text.slice(0, -2), sign: "₾" };
}

// Many browsers ship without Georgian locale data and fall back to English for "ka-GE", so the
// month names are spelled out here. Only the time zone conversion is left to Intl.
const MONTHS = ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"];
const MONTHS_SHORT = ["იან", "თებ", "მარ", "აპრ", "მაი", "ივნ", "ივლ", "აგვ", "სექ", "ოქტ", "ნოე", "დეკ"];

const tbilisi = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tbilisi",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parts(isoString: string) {
  const p = Object.fromEntries(tbilisi.formatToParts(new Date(isoString)).map((x) => [x.type, x.value]));
  return { year: p.year!, month: Number(p.month) - 1, day: Number(p.day), hm: `${p.hour}:${p.minute}` };
}

/** "28 დეკემბერი 2026" (Tbilisi time). */
export function date(isoString: string): string {
  const p = parts(isoString);
  return `${p.day} ${MONTHS[p.month]} ${p.year}`;
}

/** "5 დეკ, 14:20" (Tbilisi time). */
export function dateTime(isoString: string): string {
  const p = parts(isoString);
  return `${p.day} ${MONTHS_SHORT[p.month]}, ${p.hm}`;
}

/** "14:20" (Tbilisi time). */
export function time(isoString: string): string {
  return parts(isoString).hm;
}

/** Presentation only: never expose the prefix of a stored funding identifier. */
export function maskedAccount(masked: string): string {
  const lastFour = masked.trim().match(/(\d{4})$/)?.[1];
  return lastFour ? "•••• " + lastFour : "••••";
}
