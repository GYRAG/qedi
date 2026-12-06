import { isHardReason, type Cart, type DeliveryEvent, type DisputeDecision, type ReasonCode, type Receipt, type Rule } from "@qedi/shared";

/** What the bank knows when it asks the dispute agent (src/ai, #40) to explain a recommendation. The outcome is fixed. */
export interface DisputeCase {
  payment_id: string;
  complaint: string;
  outcome: DisputeDecision["outcome"];
  /** recommend()'s plain-code reasoning: the fallback whenever the agent fails. */
  why: string;
  facts: DisputeFacts;
  evidence: string[];
}

/** The bank's evidence reads for one disputed payment, for the dispute agent's tools. */
export interface DisputeReads {
  rule(): Promise<Rule>;
  cart(): Promise<Cart>;
  receipts(): Promise<Receipt[]>;
  deliveries(): Promise<{ hash: string; event: DeliveryEvent }[]>;
  verifySeal(receipt_id: string): Promise<{ ok: boolean; merkle_root: string | null; solana_tx: string | null; seal: "finalized" | "pending" }>;
}

/** The dispute agent: writes the reasoning, never the outcome. */
export type ExplainDispute = (c: DisputeCase, reads: DisputeReads) => Promise<{ reasoning: string; by?: "model" | "code" }>;

// What the evidence shows about one disputed payment. The bank gathers it in plain code (bank.ts, gatherDispute).
export interface DisputeFacts {
  /** Every receipt and delivery event carries its signer's signature and matches the payment, its cart and its rule. */
  signatures_ok: boolean;
  /** The receipts against their Solana seal. "pending": not sealed yet, so only the bank's signatures vouch for them. */
  seal: "matches" | "pending" | "mismatch" | "unreadable";
  /** What the cart breaks of the signed rule: shops, categories, per-order cap, expiry, address, amount. Empty: within it. */
  outside_rule: ReasonCode[];
  /** The customer approved this exact cart with their passkey. */
  approved: boolean;
  /** The shop's signed delivery events, in order. Simulated in the demo. */
  deliveries: DeliveryEvent["kind"][];
}

// PLAN.md §13: a fixed table recommends who pays, and an analyst confirms before any refund runs.
// Anything unclear goes to a person.
export function recommend(f: DisputeFacts): { outcome: DisputeDecision["outcome"]; why: string } {
  if (!f.signatures_ok || f.seal === "mismatch") {
    return { outcome: "human_review", why: "A record doesn't match its signature or its Solana seal, so it may have been changed: a person decides." };
  }
  if (f.seal === "unreadable") return { outcome: "human_review", why: "Couldn't read the Solana seal to check the receipts: a person decides." };
  // An approval covers only the flexible reasons the customer was shown, never a hard one.
  const uncovered = f.approved ? f.outside_rule.filter(isHardReason) : f.outside_rule;
  if (uncovered.length) {
    return { outcome: "operator_error", why: `The payment broke the signed rule (${uncovered.join(", ")}) and no approval covers it. Our checks failed, so Qedi refunds.` };
  }
  const has = (k: DeliveryEvent["kind"]) => f.deliveries.includes(k);
  if (has("wrong_item")) return { outcome: "shop_refunds", why: "The shop reported sending the wrong item, so the shop refunds." };
  if (has("failed") && has("delivered")) return { outcome: "human_review", why: "The shop reported the order both delivered and failed: a person decides." };
  if (has("failed")) return { outcome: "shop_refunds", why: "The shop reported the delivery failed, so the shop refunds." };
  if (has("delivered")) {
    return { outcome: "customer_purchase", why: `${f.approved ? "The customer approved this cart" : "The cart was within the signed rule"} and the shop reported it delivered, so it stands as the customer's purchase.` };
  }
  return { outcome: "human_review", why: "The shop sent no delivery event, so nothing shows whether it arrived: a person checks with both sides." };
}
