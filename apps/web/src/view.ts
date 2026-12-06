// Pure functions that turn bank data into what the screens show. No money decisions here:
// the bank decides, this only describes the decision in Georgian.

import type { Cart, Category, Decision, PaymentState, ReasonCode, Rule } from "@qedi/shared";
import type { RuleView } from "./api/types";
import { date, gel, maskedAccount } from "./format";
import type { IconName, ShapeName } from "./icons";
import { categoryName, declinedText, reasonLabel, shopName, stateText, t } from "./strings";

/** The design system's status tones (.q-status[data-tone]); "neutral" is the default chip. */
export type Tone = "positive" | "attention" | "review" | "negative" | "neutral";

export interface StatusView {
  label: string;
  tone: Tone;
  icon: IconName;
  /** Picks the banner colour of the payment detail (data-state in app.css). */
  key: PaymentState | "declined-you" | "declined-bank";
  note?: string;
}

// Tones and icons as in docs/design-system (qedi-guide.js and qedi-payments.js).
const byState: Record<PaymentState, { tone: Tone; icon: IconName }> = {
  pending_approval: { tone: "attention", icon: "clock" },
  reserved: { tone: "neutral", icon: "lock" },
  submitting: { tone: "neutral", icon: "send" },
  unknown: { tone: "review", icon: "search" },
  held: { tone: "neutral", icon: "pause" },
  captured: { tone: "positive", icon: "check" },
  released: { tone: "neutral", icon: "unlock" },
  refunded: { tone: "positive", icon: "return" },
  declined: { tone: "negative", icon: "stop" },
};

export function paymentStatus(p: {
  state: PaymentState;
  reasons: ReasonCode[];
  amount_tetri: number;
  refunded_tetri?: number;
}): StatusView {
  const base = { ...byState[p.state], key: p.state } as const;
  if (p.state === "declined") {
    // The customer saying no and the bank refusing the card must read differently (TEAM_PLAN.md).
    if (p.reasons.includes("CUSTOMER_DECLINED")) {
      return { ...declinedText.byCustomer, tone: "neutral", icon: "cross", key: "declined-you" };
    }
    if (p.reasons.includes("PAYMENT_DECLINED")) return { ...declinedText.byBank, ...base, key: "declined-bank" };
    const first = p.reasons[0];
    return { label: stateText.declined.label, note: first ? reasonLabel(first) : undefined, ...base, key: "declined-bank" };
  }
  if (p.state === "refunded" && p.refunded_tetri !== undefined && p.refunded_tetri < p.amount_tetri) {
    return { label: declinedText.partialRefund(gel(p.refunded_tetri)), ...base };
  }
  return { ...stateText[p.state], ...base };
}

/** Payments that still need the customer's eye: not final yet. */
export const OPEN_STATES: ReadonlySet<PaymentState> = new Set(["pending_approval", "reserved", "submitting", "unknown", "held"]);

/** Amounts that did not leave the card read as struck through in the history. */
export const isVoid = (p: { state: PaymentState }) => p.state === "declined" || p.state === "released";

export interface RuleLine {
  label: string;
  value: string;
  icon: IconName;
}

/** The rule as the customer reads it, built from the same fields the bank checks. */
export function ruleLines(rule: Rule): RuleLine[] {
  const lines: RuleLine[] = [];
  if (rule.period) {
    lines.push({ icon: "cal", label: t.rule.budget, value: `${gel(rule.period.budget_tetri)} ${t.rule.perPeriod(rule.period.kind)}` });
  }
  if (rule.total_budget_tetri !== undefined) {
    lines.push({ icon: "cal", label: t.rule.total, value: `${gel(rule.total_budget_tetri)}, ${t.rule.totalNote}` });
  }
  if (rule.per_order_max_tetri !== undefined) {
    lines.push({ icon: "cart", label: t.rule.perOrder, value: `${gel(rule.per_order_max_tetri)}-მდე, ${t.rule.perOrderNote}` });
  }
  lines.push({ icon: "ask", label: t.rule.overLimit, value: t.rule.overLimitValue[rule.over_limit] });
  lines.push({ icon: "tag", label: t.rule.categories, value: rule.categories.map((c) => categoryName[c]).join(", ") });
  for (const [category, budget] of Object.entries(rule.category_budgets_tetri ?? {})) {
    if (budget === undefined) continue;
    lines.push({ icon: "tag", label: t.rule.categoryBudget(categoryName[category as Category]), value: gel(budget) });
  }
  lines.push({ icon: "store", label: t.rule.shops, value: rule.shops.map(shopName).join(", ") });
  lines.push({ icon: "clock", label: t.rule.expires, value: date(rule.expires_at) });
  if (rule.funding.kind === "tbc_saved_card") {
    lines.push({ icon: "wallet", label: t.rule.card, value: maskedAccount(rule.funding.masked) });
  }
  return lines;
}

export interface BudgetView {
  kind: "week" | "month" | "total";
  limit_tetri: number;
  available_tetri: number;
  /** Present when the bank reports how the used part splits; otherwise only "spent" is shown. */
  held_tetri?: number;
  spent_tetri: number;
}

/** The budget the hero shows: the period budget if the rule has one, else the total budget. */
export function budgetView(view: RuleView): BudgetView | undefined {
  const { rule, remaining, period_usage } = view;
  if (rule.period && remaining.period_tetri !== undefined) {
    const limit = rule.period.budget_tetri;
    const available = remaining.period_tetri;
    if (period_usage) {
      return { kind: rule.period.kind, limit_tetri: limit, available_tetri: available, ...period_usage };
    }
    return { kind: rule.period.kind, limit_tetri: limit, available_tetri: available, spent_tetri: limit - available };
  }
  if (rule.total_budget_tetri !== undefined && remaining.total_tetri !== undefined) {
    const limit = rule.total_budget_tetri;
    return { kind: "total", limit_tetri: limit, available_tetri: remaining.total_tetri, spent_tetri: limit - remaining.total_tetri };
  }
  return undefined;
}

/** True for the five categories of the contract. A declined cart can carry anything. */
export const isCategory = (value: unknown): value is Category => typeof value === "string" && Object.hasOwn(categoryName, value);

/** The category most of a cart's items are in, for its icon. Unknown categories count as none. */
export function cartCategory(cart: Cart): Category {
  const counts = new Map<Category, number>();
  for (const item of cart.items) {
    if (isCategory(item.category)) counts.set(item.category, (counts.get(item.category) ?? 0) + item.qty);
  }
  let best: Category = "other";
  let most = 0;
  for (const [category, n] of counts) {
    if (n > most) [best, most] = [category, n];
  }
  return best;
}

/** Icon, shape and colour for a category, after the design system's merchant glyphs. */
export const categoryGlyph: Record<Category, { icon: IconName; shape: ShapeName; color: string }> = {
  food: { icon: "leaf", shape: "pebble", color: "var(--q-lime)" },
  pharmacy: { icon: "plus", shape: "petal", color: "var(--q-lilac)" },
  household: { icon: "home", shape: "arch", color: "var(--q-peach)" },
  electronics: { icon: "bag", shape: "ticket", color: "var(--q-peach)" },
  other: { icon: "bag", shape: "ticket", color: "var(--q-peach)" },
};

/** The glyph for a cart, or the "other" glyph when there is no cart or no known category. */
export const glyphFor = (cart: Cart | null) => categoryGlyph[cart ? cartCategory(cart) : "other"];

/** The bank's rule summary, one enforced term per line. The words stay exactly the bank's. */
export const summaryParts = (summary: string): string[] =>
  summary.split(" · ").map((part) => part.trim()).filter(Boolean);

/**
 * The customer said yes to this over-limit payment. pending_approval → reserved only happens on
 * a yes, so a "reserved" receipt proves it, even if TBC later declined the payment. A refusal or
 * an expired cart goes straight to "declined" and leaves no "reserved" receipt.
 */
export const approvedByCustomer = (p: { approval_id?: string; receipts: { payload: { state: PaymentState } }[] }) =>
  !!p.approval_id && p.receipts.some((r) => r.payload.state === "reserved");

/** Distinct products in a cart ("7 ნივთი"), not the sum of quantities. */
export const itemCount = (cart: Cart) => cart.items.length;

/**
 * How the agent chat shows the bank's Decision. "unknown" is its own state, never a decline: the
 * reservation stays and nothing is resent until the bank settles it.
 */
export function decisionView(d: Decision): { label: string; note?: string; tone: Tone; icon: IconName } {
  switch (d.status) {
    case "approved":
      return { label: t.chat.decision.approved, note: t.chat.decision.approvedNote, tone: "positive", icon: "check" };
    case "pending_approval":
      return { label: t.chat.decision.pending, note: t.chat.decision.pendingNote, tone: "attention", icon: "clock" };
    case "unknown":
      return { label: t.chat.decision.unknown, note: t.chat.decision.unknownNote, tone: "review", icon: "search" };
    case "declined":
      if (d.reasons.includes("CUSTOMER_DECLINED")) return { ...declinedText.byCustomer, tone: "neutral", icon: "cross" };
      if (d.reasons.includes("PAYMENT_DECLINED")) return { ...declinedText.byBank, tone: "negative", icon: "stop" };
      return { label: t.chat.decision.declined, tone: "negative", icon: "stop" };
  }
}
