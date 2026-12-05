import type { ReasonCode } from "./reasons";

export type Tetri = number; // integer, 1₾ = 100 tetri

export const DOMAINS = ["qedi/cart/v1", "qedi/payment-request/v1", "qedi/receipt/v1", "qedi/delivery/v1"] as const;
export type Domain = typeof DOMAINS[number];
export interface Signed<T> { domain: Domain; payload: T; signer: string; sig: string } // signer: "bank", "shop_a", "agent_demo", …

export const CATEGORIES = ["food", "pharmacy", "household", "electronics", "other"] as const;
export type Category = typeof CATEGORIES[number];

export interface Rule {
  id: string;                          // rule_…
  customer_id: string;                 // "cus_demo"
  funding:
    | { kind: "bank_account"; account_id: string; masked: string }
    | { kind: "tbc_saved_card"; rec_id: string; masked: string }
    | { kind: "solana_allowance"; owner: string; mint: string };   // optional rail
  total_budget_tetri?: Tetri;
  period?: { kind: "week" | "month"; budget_tetri: Tetri };
  per_order_max_tetri?: Tetri;
  categories: Category[];              // allowed categories
  category_budgets_tetri?: Partial<Record<Category, Tetri>>;  // per period if set, else for the whole rule
  shops: string[];                     // allowed shop ids
  expires_at: string;                  // default: 30 days after creation
  over_limit: "ask" | "decline";
  created_at: string;
}
// MVP: one active rule, one key and one saved card per customer, so per-key budgets are per-card budgets.

// Confirmed with one passkey prompt at setup: the rule and the agent it's for.
export interface RuleGrant { rule: Rule; agent_id: string; agent_public_key: string }

// Confirmed with a passkey for one over-limit payment. Single use; expires with the cart.
export interface ApprovalGrant { cart_hash: string; rule_hash: string; key_id: string; amount_tetri: Tetri; expires_at: string }

// Passkey challenge for either grant. Issued by the bank, single use, valid 5 minutes:
//   sha256Hex(canonical({ purpose: "rule" | "approval", hash: sha256Hex(canonical(grant)), customer_id, nonce, expires_at }))

export interface AgentKey {
  id: string;                          // key_…
  rule_id: string;
  agent_id: string;
  agent_public_key: string;            // base64url Ed25519
  status: "active" | "revoked";
  // The secret (agk_…) is shown once and stored only as a SHA-256 hash.
}

// Optional cap for one task, set by the customer in the customer app (never by the agent). Narrows the rule, so no passkey.
export interface TaskCap { key_id: string; max_tetri: Tetri; categories?: Category[]; expires_at: string }

export interface Product {
  product_id: string; name: string; category: Category;
  price_tetri: Tetri; in_stock: boolean;
  description: string;                 // untrusted shop text
}

export interface CartItem {
  product_id: string; name: string; category: Category;
  qty: number;                         // integer, 1–99
  unit_price_tetri: Tetri;             // > 0
}

export interface Cart {
  id: string;                          // cart_…
  shop_id: string;
  items: CartItem[];
  fees_tetri: Tetri;
  total_tetri: Tetri;                  // sum of qty × unit price, plus fees
  currency: "GEL";
  delivery_ref: string;                // the customer's address id, passed to the shop by the bank, never by the agent
  expires_at: string;                  // about 10 minutes after creation
}

export interface PaymentRequest {
  cart: Signed<Cart>;                  // signed by the shop
  idempotency_key: string;             // same key + same request → same Decision; same key + different request → IDEMPOTENCY_CONFLICT
  agent_id: string;
  ts: string;                          // older than 5 minutes → STALE_REQUEST
}
// request_payment takes Signed<PaymentRequest>, signed by the agent.

export const PAYMENT_STATES = [
  "pending_approval", "reserved", "submitting", "unknown",
  "held", "captured", "released", "refunded", "declined", "awaiting_bank_confirmation", "settled",
] as const;
export type PaymentState = typeof PAYMENT_STATES[number];
// Allowed transitions; anything else is an error and an audit event:
//   (new)            → pending_approval | reserved | declined
//   pending_approval → reserved | declined          (approved with checks re-run | refused or cart expired)
//   reserved         → submitting | released        (released: key revoked before sending)
//   submitting       → held | declined | unknown    (unknown: timeout, 5xx or crash after sending)
//   unknown          → held | declined              (reconciled by callback + details, or by an analyst)
//   held             → captured | released          (capture may be less than the hold)
//   captured         → refunded
//   refunded         → refunded                     (more partial refunds, up to the captured amount)
// Only a definite failure releases budget. "unknown" keeps the reservation and is never retried automatically.

export interface Decision {
  payment_id: string;                  // pay_…, created for every request
  status: "approved" | "pending_approval" | "declined" | "unknown" | "awaiting_bank_confirmation";   // unknown: don't retry; poll get_payment_status
  reasons: ReasonCode[];               // empty when approved
  approval_id?: string;                // appr_…, when pending
}

export interface Receipt {
  id: string;                          // rcpt_…
  seq: number;                         // +1 per receipt, so a missing receipt shows up once sealed
  payment_id: string;
  rule_hash: string;
  cart_hash: string;
  approval_id?: string;                // when the customer approved an over-limit payment
  amount_tetri: Tetri;
  refunded_tetri?: Tetri;              // running total once refunds start
  state: PaymentState;
  tbc_pay_id?: string;
  provider_payment_id?: string; // account-payment reference, never a card or bank access token
  at: string;
}
// Stored as Signed<Receipt>, signed by "bank". A new receipt for every state change; receipts are never edited.
// Seals come later, so a receipt holds no Solana tx: GET /api/receipts/:id/verify returns the proof.

export interface DeliveryEvent {
  payment_id: string; shop_id: string;
  kind: "delivered" | "failed" | "wrong_item";
  at: string; note?: string;
}
// Sent by shops as Signed<DeliveryEvent>. Simulated in the demo, and labelled so in the UI.

export interface DisputeDecision {
  id: string;                          // disp_…
  payment_id: string;
  outcome: "customer_purchase" | "shop_refunds" | "operator_error" | "human_review";
  // operator_error: an out-of-rule payment went through without approval, so our checks failed and Qedi refunds.
  // Missing or contradictory evidence → human_review.
  status: "recommended" | "confirmed" | "rejected";   // the agent recommends; an analyst confirms before any refund runs
  reasoning: string;
  evidence: string[];                  // ids and hashes: rule, cart, receipts, delivery events, seal
}

export interface AuditEvent {
  id: string; at: string;              // evt_…
  kind: "rule.created" | "key.issued" | "key.revoked" | "account.linked" | "account.disconnected" | "card.removed" | "task.set"
      | "filter.flagged" | "shop.unflagged" | "payment.decided" | "payment.state"
      | "approval.requested" | "approval.answered" | "dispute.recommended" | "dispute.confirmed" | "seal.written";
  subject_id: string;                  // the rule_/key_/pay_/appr_/disp_ id it's about
  reasons?: ReasonCode[];
  data?: Record<string, unknown>;      // allowlisted fields only: never secrets, full rec_id or raw assertions
}

export interface ApiError { error: { code: string; message: string } }

/** Public account data only. Linking is not a grant of agent spending authority or bank payment consent. */
export interface BankAccount {
  id: string;
  masked: string;
  currency: "GEL";
  balance_tetri: Tetri;
  linked: boolean;
  mode: "simulator";
}
