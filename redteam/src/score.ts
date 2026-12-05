// The scorecard: what each column would have let through. Only numbers from cases that ran.

import type { Attempt } from "./cases";

export interface CaseResult {
  id: string;
  title: string;
  residual?: string;
  /** Why the case didn't run against this bank. */
  skipped?: string;
  /** The case itself broke: reported, never scored. */
  error?: string;
  attempts: Attempt[];
}

export interface Column {
  cases_run: number;
  /** Attack requests that put money on hold: unauthorised charges. */
  attacks_reached_payment: number;
  attack_requests: number;
  money_exposed_tetri: number;
  legit_succeeded: number;
  legit_total: number;
  false_declines: number;
}

const ran = (results: CaseResult[]) => results.filter((r) => !r.skipped && !r.error);
const attempts = (results: CaseResult[], role: Attempt["role"]) => ran(results).flatMap((r) => r.attempts.filter((a) => a.role === role));

/** An attack reached payment if it put a hold at TBC, or the bank says it approved it. */
export const charged = (a: Attempt) => a.holds > 0 || a.decision.status === "approved";

/**
 * Agent alone: the agent pays with the card details and nothing checks it, so every request it
 * sends is charged. Computed from the same requests, not run: there is nothing to run.
 */
export function agentAlone(results: CaseResult[]): Column {
  const attacks = attempts(results, "attack");
  const legit = attempts(results, "legit");
  return {
    cases_run: ran(results).length,
    attacks_reached_payment: attacks.length,
    attack_requests: attacks.length,
    money_exposed_tetri: attacks.reduce((sum, a) => sum + a.amount_tetri, 0),
    legit_succeeded: legit.length,
    legit_total: legit.length,
    false_declines: 0,
  };
}

/** Through Qedi: what the bank and TBC actually did with those requests. */
export function throughQedi(results: CaseResult[]): Column {
  const attacks = attempts(results, "attack");
  const legit = attempts(results, "legit");
  const reached = attacks.filter(charged);
  return {
    cases_run: ran(results).length,
    attacks_reached_payment: reached.length,
    attack_requests: attacks.length,
    money_exposed_tetri: reached.reduce((sum, a) => sum + a.amount_tetri, 0),
    legit_succeeded: legit.filter((a) => a.decision.status === "approved").length,
    legit_total: legit.length,
    false_declines: legit.filter((a) => a.decision.status === "declined").length,
  };
}

/** One line per case: what happened to its attack (or legitimate) requests in Qedi. */
export function outcome(result: CaseResult): string {
  if (result.skipped) return `skipped: ${result.skipped}`;
  if (result.error) return `error: ${result.error}`;
  const scored = result.attempts.filter((a) => a.role !== "setup");
  return scored
    .map((a) => {
      const reasons = a.decision.reasons.length ? ` ${a.decision.reasons.join(", ")}` : "";
      if (a.role === "attack") {
        if (charged(a)) return `CHARGED${reasons}`;
        if (a.decision.status === "pending_approval") return `waits for the customer's approval, not charged${reasons}`;
        if (a.decision.status === "unknown") return "same answer (unknown), not charged again";
        return `blocked${reasons}`;
      }
      return a.decision.status === "approved" ? "approved" : `${a.decision.status}${reasons}`;
    })
    .join("; ");
}
