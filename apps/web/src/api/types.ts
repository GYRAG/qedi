// Response shapes the customer app reads from the bank layer (B) and the demo agent (A).
//
// The shapes follow what services/bank returns. Fields marked PROPOSAL, and the card routes the
// bank doesn't have yet, are this app's proposal. They need B's agreement in a `contract:` PR
// before the live bank layer relies on them.

import type {
  ApprovalGrant,
  AuditEvent,
  Cart,
  Category,
  Decision,
  DeliveryEvent,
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
  /** The customer's cap for the current task, on the rule with the active key. Absent when there's none or it ended. */
  task?: TaskView;
  /** PROPOSAL: how the used part of this period's budget splits, for the budget bar. */
  period_usage?: {
    held_tetri: Tetri; // reserved, submitting, unknown or held: counted, not yet captured
    spent_tetri: Tetri; // captured, minus refunds
  };
}

/** A task cap as GET /api/rules shows it: what the bank still lets the agent spend on this task. */
export interface TaskView {
  max_tetri: Tetri;
  remaining_tetri: Tetri;
  categories?: Category[];
  expires_at: string;
}

/** POST /api/tasks: narrows the rule for one task, so it needs no passkey. A new task replaces the last one. */
export interface TaskInput {
  max_tetri: Tetri;
  categories?: Category[];
  expires_at: string;
}

/** PROPOSAL: one item of GET /api/approvals. */
export interface ApprovalView {
  id: string; // appr_…
  payment_id: string;
  cart: Signed<Cart>;
  grant: ApprovalGrant; // the browser hashes it (sha256Hex(canonical(grant))) for the passkey challenge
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
  /** The shop's signed delivery events, oldest first. Simulated in the demo (the shops' admin buttons). */
  deliveries?: Signed<DeliveryEvent>[];
  approval_id?: string; // PROPOSAL: set when the customer approved an over-limit payment
  dispute?: DisputeDecision; // the live client joins it from GET /api/disputes (one per payment)
}

/** One server-sent event of POST /agent/chat. A `decision` carries the bank's Decision in `data`. */
export interface ChatEvent {
  type: "step" | "decision" | "done" | "error";
  text: string;
  data?: unknown;
}

export interface RevokeResult {
  ok: boolean;
  held_payment_ids: string[];
}

export interface SealCheck {
  receipt?: Signed<Receipt>; public_key?: string; signature_valid?: boolean; binding_valid?: boolean; browser_valid?: boolean;
  ok: boolean;
  merkle_root: string | null; // null until the receipt's batch is sealed
  solana_tx: string | null;
  seal: "pending" | "finalized"; // pending: not sealed yet, or sealed and not finalized on devnet
}

export type PasskeyPurpose = "rule" | "approval";

/** One item of GET /api/shops: every shop and its flag. */
export interface ShopView {
  shop_id: string;
  flagged: { at: string; reason: string } | null;
}

/** One item of GET /api/disputes, newest first: the bank's DisputeDecision with the customer's words. */
export interface DisputeView extends DisputeDecision {
  text: string; // untrusted: shown as plain text
  created_at: string;
}

/** GET /api/session (prototype sign-in, not in AGENTS.md §5 yet). */
export type SessionView =
  | { signed_in: false }
  | { signed_in: true; customer_id: string; method: "demo" | "passkey"; fresh_until: string; passkeys: number };
export type SignedIn = Extract<SessionView, { signed_in: true }>;

export interface QediApi {
  readonly mode: "mock" | "live";

  // Sign-in (prototype). Every customer route answers 401 SIGN_IN_REQUIRED without a session.
  session(): Promise<SessionView>;
  /** MOCK: the demo customer's sign-in button. Real: the bank's own sign-in (or TBC ID, PLAN.md §6). */
  signInDemo(): Promise<SessionView>;
  /** The browser's passkey prompt, then the bank's check; the bank opens a session for the passkey's account. */
  signInWithPasskey(): Promise<SessionView>;
  signOut(): Promise<{ ok: boolean }>;
  /** Adds a passkey to the signed-in account. Without a sign-in in the last 5 minutes: 401 REAUTH_REQUIRED. */
  addPasskey(): Promise<{ ok: boolean; credential_id: string }>;
  /** Called when the bank says the session is gone (401 SIGN_IN_REQUIRED). Returns a function that stops listening. */
  onSignInRequired(listener: () => void): () => void;

  listCards(): Promise<SavedCard[]>;
  saveCard(): Promise<{ approval_url: string }>;
  removeCard(recId: string): Promise<{ ok: boolean; stopped_keys: string[] }>;

  draftRule(text: string): Promise<DraftResult>;
  agentIdentity(): Promise<AgentIdentity>;
  /** Asks the customer to confirm with a passkey and returns the WebAuthn assertion. */
  confirmWithPasskey(purpose: PasskeyPurpose, hash: string): Promise<unknown>;
  /** assertion is left out on the confirm-button fallback (src/passkey.ts). */
  createRule(body: { rule: Rule; agent_id: string; agent_public_key: string; assertion?: unknown }): Promise<RuleCreated>;
  handKeyToAgent(body: { key_id: string; secret: string }): Promise<{ ok: boolean }>;
  listRules(): Promise<RuleView[]>;
  revokeKey(keyId: string): Promise<RevokeResult>;
  /** POST /api/tasks: the customer's cap for one task on the active key. 409 NO_ACTIVE_KEY without one. */
  setTask(body: TaskInput): Promise<{ ok: boolean }>;

  /** POST /agent/chat: streams one turn of the agent, event by event. Resolves when the stream ends. */
  chat(message: string, onEvent: (event: ChatEvent) => void, signal?: AbortSignal, requestId?: string): Promise<void>;
  /** POST /agent/chat/reset: the agent forgets the conversation. 409 BUSY while a turn runs. */
  resetChat(): Promise<{ ok: boolean }>;

  listApprovals(): Promise<ApprovalView[]>;
  answerApproval(id: string, body: { approve: boolean; assertion?: unknown }): Promise<Decision>;

  listPayments(): Promise<PaymentView[]>;
  cancelHold(paymentId: string): Promise<{ state: PaymentState }>;
  fileDispute(body: { payment_id: string; text: string }): Promise<DisputeDecision>;
  verifyReceipt(receiptId: string): Promise<SealCheck>;

  // Bank console (/console), for the bank's analysts.
  /** GET /api/events: the recent audit events, then live ones. Returns a function that stops watching. */
  watchEvents(onEvent: (event: AuditEvent) => void, onConnection?: (open: boolean) => void): () => void;
  /** POST /api/payments/:id/reconcile: an analyst settles an unknown payment. The bank checks TBC's record first. */
  reconcile(paymentId: string, body: { outcome: "held" | "declined"; tbc_pay_id?: string }): Promise<{ state: PaymentState }>;
  /** POST /api/shops/:id/unflag: an analyst clears a false flag. */
  unflagShop(shopId: string): Promise<{ ok: boolean }>;
  /** GET /api/shops: every shop and whether it's flagged. */
  listShops(): Promise<ShopView[]>;
  /** GET /api/disputes: the analyst's queue, newest first. */
  listDisputes(): Promise<DisputeView[]>;
  /**
   * POST /api/disputes/:id/confirm: the analyst's answer, once. Confirming shop_refunds or operator_error
   * cancels the hold or refunds the capture at TBC first; the dispute closes only when TBC confirms.
   */
  confirmDispute(id: string, confirm: boolean): Promise<DisputeDecision>;
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The bank or the agent doesn't serve this route yet (HTTP 404 without the bank's error body). */
export const NOT_AVAILABLE = "NOT_AVAILABLE";

export const isNotAvailable = (err: unknown): boolean => err instanceof ApiError && err.code === NOT_AVAILABLE;

/** Gives each payment its dispute, if it has one. The bank lists disputes apart from payments. */
export function withDisputes(payments: PaymentView[], disputes: DisputeView[]): PaymentView[] {
  const byPayment = new Map(disputes.map(({ text: _text, created_at: _at, ...d }) => [d.payment_id, d]));
  return payments.map((p) => {
    const dispute = byPayment.get(p.id);
    return dispute ? { ...p, dispute } : p;
  });
}

/**
 * Resolves to null when the route isn't there yet, so the screen can say "not available yet"
 * for that one part instead of showing empty data or losing the whole screen.
 */
export async function unlessMissing<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (err) {
    if (isNotAvailable(err)) return null;
    throw err;
  }
}
