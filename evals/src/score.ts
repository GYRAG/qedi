// Compares one draftRule result with a case's expectation. Pure code, no model.
import type { Rule } from "@qedi/shared";
import type { ExpectedRule, RuleCase } from "./rule-cases";

export type DraftResult = { rule: Rule; summary: string; rule_hash: string } | { needs_clarification: string };
export interface Score { pass: boolean; problems: string[] }

const DAY_MS = 864e5;
const DEFAULT_DAYS = 30;
const show = (v: unknown) => (v === undefined ? "—" : JSON.stringify(v));
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function score(c: RuleCase, r: DraftResult): Score {
  const problems: string[] = [];
  if ("clarify" in c.expect) {
    if (!("needs_clarification" in r)) problems.push(`expected a clarifying question, got a rule: ${r.summary}`);
    return { pass: problems.length === 0, problems };
  }
  if ("needs_clarification" in r) return { pass: false, problems: [`expected a rule, got a question: ${r.needs_clarification}`] };

  const want: ExpectedRule = c.expect.rule;
  const got = r.rule;
  if (!sameSet(got.categories, want.categories)) problems.push(`categories: want ${show(want.categories)}, got ${show(got.categories)}`);
  // Exact match for every limit, including absence: a limit the customer didn't give is a failure.
  for (const k of ["total_budget_tetri", "period", "per_order_max_tetri", "category_budgets_tetri", "over_limit"] as const) {
    if (show(norm(got[k])) !== show(norm(want[k]))) problems.push(`${k}: want ${show(want[k])}, got ${show(got[k])}`);
  }
  const days = Math.round((Date.parse(got.expires_at) - Date.parse(got.created_at)) / DAY_MS);
  const [lo, hi] = Array.isArray(want.expires_days) ? want.expires_days : [want.expires_days ?? DEFAULT_DAYS, want.expires_days ?? DEFAULT_DAYS];
  if (days < lo || days > hi) problems.push(`expires: want ${lo === hi ? lo : `${lo}–${hi}`} days, got ${days}`);
  return { pass: problems.length === 0, problems };
}

/** Key order and empty objects don't matter. */
function norm(v: unknown): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const entries = Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? Object.fromEntries(entries) : undefined;
}
