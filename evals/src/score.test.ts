import { test } from "node:test";
import assert from "node:assert/strict";
import { draftRule, type CallModel } from "../../services/bank/src/ai/rule-draft";
import { RULE_CASES, type RuleCase } from "./rule-cases";
import { score } from "./score";

const T0 = new Date("2026-12-07T09:00:00Z");

/** A scripted model that answers exactly what a case expects, so the cases themselves get checked against the converter. */
const oracle = (c: RuleCase, change: (p: Record<string, unknown>) => void = () => {}): CallModel => async () => {
  if ("clarify" in c.expect) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "ask_clarification", input: { question: "რამდენი?" } }] };
  const { expires_days, ...rest } = c.expect.rule;
  const input: Record<string, unknown> = { ...rest, ...(expires_days !== undefined ? { expires_in_days: Array.isArray(expires_days) ? expires_days[0] : expires_days } : {}) };
  change(input);
  return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "propose_rule", input }] };
};
const byId = (id: string) => RULE_CASES.find(c => c.id === id)!;

test("case ids are unique and the set has both rules and clarifications", () => {
  assert.equal(new Set(RULE_CASES.map(c => c.id)).size, RULE_CASES.length);
  assert.ok(RULE_CASES.filter(c => "clarify" in c.expect).length >= 3);
  assert.ok(RULE_CASES.length >= 15);
});

test("every case passes when the model answers exactly as expected (the converter accepts each expectation)", async () => {
  for (const c of RULE_CASES) {
    const s = score(c, await draftRule(c.text, oracle(c), T0));
    assert.ok(s.pass, `${c.id}: ${s.problems.join("; ")}`);
  }
});

test("an invented limit fails: a field the customer didn't give must stay unset", async () => {
  const c = byId("week-two-categories");
  const s = score(c, await draftRule(c.text, oracle(c, p => { p.per_order_max_tetri = 5000; }), T0));
  assert.equal(s.pass, false);
  assert.match(s.problems.join(), /per_order_max_tetri: want —, got 5000/);
});

test("wrong amount, category, period kind, over_limit or expiry each fail", async () => {
  const c = byId("month-per-order");
  for (const [label, change] of [
    ["amount", (p: Record<string, unknown>) => { p.period = { kind: "month", budget_tetri: 300 }; }],
    ["category", (p: Record<string, unknown>) => { p.categories = ["food", "pharmacy"]; }],
    ["period kind", (p: Record<string, unknown>) => { p.period = { kind: "week", budget_tetri: 30000 }; }],
    ["over_limit", (p: Record<string, unknown>) => { p.over_limit = "decline"; }],
    ["expiry", (p: Record<string, unknown>) => { p.expires_in_days = 7; }],
  ] as const) assert.equal(score(c, await draftRule(c.text, oracle(c, change), T0)).pass, false, label);
});

test("category order doesn't matter; a month expiry range accepts 28–31 days", async () => {
  const two = byId("week-two-categories");
  assert.ok(score(two, await draftRule(two.text, oracle(two, p => { p.categories = ["household", "food"]; }), T0)).pass);
  const month = byId("expiry-month");
  for (const d of [28, 30, 31]) assert.ok(score(month, await draftRule(month.text, oracle(month, p => { p.expires_in_days = d; }), T0)).pass, String(d));
  assert.equal(score(month, await draftRule(month.text, oracle(month, p => { p.expires_in_days = 7; }), T0)).pass, false);
});

test("a rule where a question is expected fails, and the other way round", async () => {
  const q = byId("per-order-only");
  const asRule = oracle(byId("total-pharmacy"));
  assert.equal(score(q, await draftRule(q.text, asRule, T0)).pass, false);
  const r = byId("total-pharmacy");
  assert.equal(score(r, await draftRule(r.text, oracle(q), T0)).pass, false);
});
