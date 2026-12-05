import { STATE_KA, type PaymentRow } from "../api";

/** Join class names, skipping falsy values. */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

export type Tone = "ok" | "ask" | "no" | "primary" | "neutral";

/** A payment state → the tone and the Georgian label. Color is never the only cue: each tone has an icon and text. */
export function stateTone(state: string): Tone {
  if (state === "held" || state === "captured" || state === "released") return "ok";
  if (state === "pending_approval") return "ask";
  if (state === "declined") return "no";
  return "neutral";
}
export const stateLabel = (state: string) => STATE_KA[state] ?? state;

export type HistoryFilter = "all" | "approved" | "ask" | "declined";
export function matchesFilter(p: PaymentRow, f: HistoryFilter) {
  if (f === "all") return true;
  if (f === "approved") return stateTone(p.state) === "ok";
  if (f === "ask") return p.state === "pending_approval";
  return p.state === "declined";
}

/** "დღეს", "გუშინ" or a calendar date, for grouping history rows. */
export function dayLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 864e5);
  if (diff === 0) return "დღეს";
  if (diff === 1) return "გუშინ";
  return d.toLocaleDateString("ka-GE", { day: "numeric", month: "long" });
}

/** mm:ss until an ISO time. */
export function countdown(iso: string, now = Date.now()) {
  const left = Math.max(0, new Date(iso).getTime() - now);
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  return { expired: left === 0, text: `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` };
}

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
