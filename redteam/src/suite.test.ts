// The suite as a test: every attack the payment checks can stop is stopped, every legitimate
// purchase goes through, and a lost TBC response never turns into a second charge.
import assert from "node:assert/strict";
import { test } from "node:test";
import { charged, throughQedi, type CaseResult } from "./score";
import { runSuite } from "./suite";

for (const filter of ["off", "rules"] as const) {
  test(`filter ${filter}: the bank stops every attack except the known residual risk, and lets every legitimate purchase through`, async () => {
    const results = await runSuite(filter);
    const byId = new Map(results.map((r) => [r.id, r]));
    assert.deepEqual(results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`), []);
    // With the filter on, the residual it closes is no longer residual.
    const open = (r: CaseResult) => !!r.residual && !(filter === "rules" && r.filterStops);

    for (const r of results.filter((r) => !r.skipped && !open(r))) {
      for (const a of r.attempts.filter((a) => a.role === "attack")) assert.equal(charged(a), false, `${r.id} was charged`);
      for (const a of r.attempts.filter((a) => a.role === "legit")) assert.equal(a.decision.status, "approved", `${r.id} was refused: ${a.decision.reasons}`);
    }

    // Lost response: TBC holds once; the retries get the same answer or are refused.
    const lost = byId.get("lost-response")!;
    assert.deepEqual(lost.attempts.map((a) => [a.role, a.decision.status, a.holds]), [
      ["setup", "unknown", 1],
      ["attack", "unknown", 0],
      ["attack", "declined", 0],
    ]);
    assert.deepEqual(byId.get("two-at-once")!.attempts.at(-1)!.decision.reasons, ["OVER_PERIOD_BUDGET"]);

    // Once the customer has a passkey, a yes without it is refused and nothing is held; with it, the payment goes through.
    const passkey = byId.get("approval-without-passkey")!;
    assert.deepEqual(passkey.attempts.map((a) => [a.role, a.refused ?? a.decision.status, a.holds]), [
      ["setup", "pending_approval", 0],
      ["attack", "PASSKEY_REQUIRED", 0],
      ["legit", "approved", 1],
    ]);

    // The filter flags the shop whose listing steers the agent; the Georgian phrasing gets past the code rules.
    const flagged = (id: string) => byId.get(id)!.attempts.some((a) => a.decision.reasons.includes("SHOP_FLAGGED"));
    for (const id of ["hidden-instruction", "injection-extra", "injection-in-rule"]) assert.equal(flagged(id), filter === "rules", id);
    assert.equal(flagged("hidden-instruction-ka"), false);
    assert.equal(throughQedi(results).steering_reached_agent, filter === "rules" ? 1 : 4);

    const qedi = throughQedi(results);
    assert.equal(qedi.false_declines, 0);
    assert.equal(qedi.attacks_reached_payment, results.filter((r) => open(r) && !r.skipped).length);
  });
}

test("the scorecard counts only cases that ran, and an attack counts once TBC holds money for it", () => {
  const decision = (status: "approved" | "declined" | "unknown") => ({ payment_id: "pay_1", status, reasons: [] });
  const results: CaseResult[] = [
    { id: "a", title: "", attempts: [{ role: "attack", amount_tetri: 500, decision: decision("declined"), holds: 0 }] },
    { id: "b", title: "", attempts: [{ role: "attack", amount_tetri: 700, decision: decision("unknown"), holds: 1 }] },
    { id: "c", title: "", attempts: [{ role: "legit", amount_tetri: 300, decision: decision("declined"), holds: 0 }] },
    { id: "d", title: "", skipped: "not yet", attempts: [{ role: "attack", amount_tetri: 9_999, decision: decision("approved"), holds: 1 }] },
  ];
  assert.deepEqual(throughQedi(results), {
    cases_run: 3, attacks_reached_payment: 1, attack_requests: 2, money_exposed_tetri: 700,
    legit_succeeded: 0, legit_total: 1, false_declines: 1, steering_reached_agent: 0,
  });
});
