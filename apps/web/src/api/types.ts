// Response shapes the customer app reads from the bank layer (B) and the demo agent (A).
//
// GET /api/rules and GET /api/payments follow what services/bank returns today (bank-core).
// Fields marked PROPOSAL, and the routes the bank doesn't have yet (cards, rule drafts,
// approvals, cancel, disputes, receipt checks, WebAuthn), are this app's proposal. They need
// B's agreement in a `contract:` PR before the live bank layer relies on them.

import type {
  ApprovalGrant,
  Cart,
  Category,
  Decision,
  DisputeDecision,
  PaymentState,
  ReasonCode,
  Receipt,
  Rule,
  Signed,
  Tetri,
} from "@qedi/shared";

export interface SavedCard {
  rec_id: string; // masked by the bank
  masked: string;
}

export type DraftResult =
  | { rule: Rule; summary: string; rule_hash: string }
  | { needs_clarification: string };

export interface AgentIdentity {
  agent_id: string;
  public_key: string;
}

export interface RuleCreated {
  rule_id: string;
  key_id: string;
  secret: string; // agk_…, shown once
}

/** One item of GET /api/rules, newest first. */
export interface RuleView {
  rule: Rule; // funding.rec_id arrives masked
  rule_hash: string;
  summary?: string; // the bank's own wording of the rule
  key: { id: string; agent_id: string; status: "active" | "revoked"; revoked_at?: string /* PROPOSAL */ } | null;
  remaining: {
    total_tetri?: Tetri;
    period_tetri?: Tetri;
    period_kind?: "week" | "month";
    per_order_tetri?: Tetri;
    categories_tetri?: Partial<Record<Category, Tetri>>;
  };
  /** PROPOSAL: how the used part of this period's budget splits, for the budget bar. */
  period_usage?: {
    held_tetri: Tetri; // reserved, submitting, unknown or held: counted, not yet captured
    spent_tetri: Tetri; // captured, minus refunds
  };
}

/** PROPOSAL: one item of GET /api/approvals. */
export interface ApprovalView {
  id: string; // appr_…
  payment_id: string;
  cart: Signed<Cart>;
  grant: ApprovalGrant;
  grant_hash: string; // sha256Hex(canonical(grant)), sent back with the passkey challenge request
  reasons: ReasonCode[]; // the flexible checks that failed, e.g. OVER_PER_ORDER
}

/** Which payment rail ran the call. The UI labels every payment with it (AGENTS.md §6, Mocks). */
export type Rail = "TBC" | "simulator";

/** One item of GET /api/payments, newest first. */
export interface PaymentView {
  id: string; // pay_…
  key_id?: string;
  rule_id?: string;
  state: PaymentState;
  reasons: ReasonCode[];
  shop_id: string | null;
  cart: Cart | null; // null when the request was refused before its cart could be read
  amount_tetri: Tetri;
  refunded_tetri?: Tetri;
  tbc_pay_id?: string | null;
  rail: Rail;
  created_at: string;
  updated_at: string;
  receipts: Signed<Receipt>[];
  approval_id?: string; // PROPOSAL: set when the customer approved an over-limit payment
  dispute?: DisputeDecision; // PROPOSAL
}

export interface RevokeResult {
  ok: boolean;
  held_payment_ids: string[];
}

export interface SealCheck {
  ok: boolean;
  merkle_root: string;
  solana_tx: string;
  seal: "pending" | "finalized";
}

export type PasskeyPurpose = "rule" | "approval";

export interface QediApi {
  readonly mode: "mock" | "live";

  listCards(): Promise<SavedCard[]>;
  saveCard(): Promise<{ approval_url: string }>;
  removeCard(recId: string): Promise<{ ok: boolean; stopped_keys: string[] }>;

  draftRule(text: string): Promise<DraftResult>;
  agentIdentity(): Promise<AgentIdentity>;
  /** Asks the customer to confirm with a passkey and returns the WebAuthn assertion. */
  confirmWithPasskey(purpose: PasskeyPurpose, hash: string): Promise<unknown>;
  createRule(body: { rule: Rule; agent_id: string; agent_public_key: string; assertion: unknown }): Promise<RuleCreated>;
  handKeyToAgent(body: { key_id: string; secret: string }): Promise<{ ok: boolean }>;
  listRules(): Promise<RuleView[]>;
  revokeKey(keyId: string): Promise<RevokeResult>;

  listApprovals(): Promise<ApprovalView[]>;
  answerApproval(id: string, body: { approve: boolean; assertion?: unknown }): Promise<Decision>;

  listPayments(): Promise<PaymentView[]>;
  cancelHold(paymentId: string): Promise<{ state: PaymentState }>;
  fileDispute(body: { payment_id: string; text: string }): Promise<DisputeDecision>;
  verifyReceipt(receiptId: string): Promise<SealCheck>;
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
