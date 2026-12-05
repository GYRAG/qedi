// Checks the demo scenario the customer app has to show (TEAM_PLAN.md, Tamar's acceptance
// criteria) against the in-browser mock. The real checks live in the bank layer's own tests.

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { approvedByCustomer, budgetView } from "../view";
import { createMockApi } from "./mock";

const fresh = () => createMockApi({ delay: 0 });

test("the seeded request is the 96 ₾ basket that delivery made 104 ₾", async () => {
  const api = fresh();
  const [approval] = await api.listApprovals();
  assert.ok(approval);
  const cart = approval.cart.payload;
  assert.equal(cart.total_tetri - cart.fees_tetri, 9_600);
  assert.equal(cart.fees_tetri, 800);
  assert.equal(cart.total_tetri, 10_400);
  assert.deepEqual(approval.reasons, ["OVER_PER_ORDER"]);
});

test("approving 104 ₾ once leaves the per-order limit at 100 ₾", async () => {
  const api = fresh();
  const [approval] = await api.listApprovals();
  const decision = await api.answerApproval(approval!.id, { approve: true, assertion: {} });

  assert.equal(decision.status, "approved");
  const [rule] = await api.listRules();
  assert.equal(rule!.rule.per_order_max_tetri, 10_000);
  assert.deepEqual(await api.listApprovals(), []);

  const paid = (await api.listPayments()).find((p) => p.id === approval!.payment_id)!;
  assert.equal(paid.state, "held");
  assert.equal(paid.approval_id, approval!.id);
});

test("declining sends CUSTOMER_DECLINED and charges nothing", async () => {
  const api = fresh();
  const [approval] = await api.listApprovals();
  const before = (await api.listRules())[0]!.remaining.period_tetri;
  const decision = await api.answerApproval(approval!.id, { approve: false });

  assert.equal(decision.status, "declined");
  assert.deepEqual(decision.reasons, ["CUSTOMER_DECLINED"]);
  assert.equal((await api.listRules())[0]!.remaining.period_tetri, before);
});

test("revoking the key drops the waiting request and lists held payments", async () => {
  const api = fresh();
  const [rule] = await api.listRules();
  const result = await api.revokeKey(rule!.key!.id);

  assert.ok(result.held_payment_ids.length > 0);
  assert.deepEqual(await api.listApprovals(), []);
  const after = (await api.listRules())[0]!;
  assert.equal(after.key!.status, "revoked");
  assert.ok(after.key!.revoked_at);
});

test("the budget bar's parts add up to the period budget", async () => {
  const api = fresh();
  const [view] = await api.listRules();
  const budget = budgetView(view!);
  assert.ok(budget);
  assert.equal(budget.available_tetri + (budget.held_tetri ?? 0) + budget.spent_tetri, budget.limit_tetri);
  // Seed: 81 ₾ paid, 42,50 ₾ held on the card and 23 ₾ still unknown (kept reserved), so 153,50 ₾ left.
  assert.equal(budget.spent_tetri, 8_100);
  assert.equal(budget.held_tetri, 6_550);
  assert.equal(budget.available_tetri, 15_350);
});

test("the drafted rule comes with a summary in the bank's format", async () => {
  const api = fresh();
  const draft = await api.draftRule("ჩემს ასისტენტს ნება მიეცი თვეში 300 ლარამდე დახარჯოს");
  assert.ok("rule" in draft);
  assert.match(draft.summary, /შეკვეთაზე მაქსიმუმ 100\.00₾/);
  assert.ok(draft.summary.includes(" · "));
});

test("an approved payment carries a reserved receipt, so it shows as approved", async () => {
  const api = fresh();
  const [approval] = await api.listApprovals();
  assert.ok(approval);
  await api.answerApproval(approval.id, { approve: true });
  const paid = (await api.listPayments()).find((p) => p.id === approval.payment_id);
  assert.ok(paid);
  assert.deepEqual(paid.receipts.map((r) => r.payload.state).slice(-3), ["reserved", "submitting", "held"]);
  assert.equal(approvedByCustomer(paid), true);
});
