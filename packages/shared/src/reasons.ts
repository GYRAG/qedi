// hard: always decline, never overridable
export const HARD_REASONS = [
  "ACCOUNT_UNAVAILABLE",
  "KEY_UNKNOWN", "KEY_REVOKED", "KEY_EXPIRED", "BAD_AGENT_SIGNATURE", "STALE_REQUEST",
  "BAD_CART_SIGNATURE", "CART_EXPIRED", "CART_ALREADY_USED",
  "INVALID_CART",       // quantity, price, currency or unknown product
  "AMOUNT_MISMATCH",    // cart total ≠ items + fees
  "DELIVERY_MISMATCH",  // delivery_ref isn't the customer's
  "IDEMPOTENCY_CONFLICT",
  "SHOP_FLAGGED",       // an analyst can clear a false flag in the console
  "APPROVAL_PENDING",   // this key already has an approval waiting
  "CUSTOMER_DECLINED", "PAYMENT_DECLINED", "INTERNAL",
] as const;

// flexible: ask the customer when rule.over_limit is "ask", otherwise decline
export const FLEXIBLE_REASONS = [
  "SHOP_NOT_ALLOWED", "CATEGORY_NOT_ALLOWED", "OVER_TASK_BUDGET",
  "OVER_PER_ORDER", "OVER_PERIOD_BUDGET", "OVER_CATEGORY_BUDGET", "OVER_TOTAL_BUDGET",
] as const;

export type ReasonCode = typeof HARD_REASONS[number] | typeof FLEXIBLE_REASONS[number];

export function isHardReason(code: ReasonCode): boolean {
  return HARD_REASONS.some(reason => reason === code);
}
