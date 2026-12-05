// Payment engine: executes an authorized payment operation against the provider and records
// what happened. Internal bank module: there is no HTTP route that accepts these commands.
// The only caller is the bank's trusted backend, and even that caller is not believed:
// every operation is re-checked with the PaymentAuthority port (authority.ts) inside the
// transaction that records it, before anything is sent.
//
// The payment invariant (AGENTS.md section 5): no new charge without a valid, current
// authorization, a uniquely bound cart and an atomic reservation. An uncertain provider
// outcome is never treated as a failure in order to retry or free the budget.
//
// Rules this file keeps:
//   1. The operation and its link to the authorized payment are stored before dispatch.
//   2. The provider is never called inside a database transaction.
//   3. One provider submission per operation id, ever. Nothing is re-sent automatically.
//   4. A timeout, a lost response or a crash after dispatch leaves the operation "unknown".
//   5. An unknown operation is resolved only by provider evidence that matches our payment
//      reference, amount and currency, or by a named analyst.
//   6. Every state change is checked against the shared transition table.
//
// Not wired into the bank: on main the bank owns the payment state machine, the database,
// receipts and the audit log, and reaches the provider through the Rail port (rail.ts).
// This engine keeps its own rail_* tables and is run only by its tests. See README.md.
import { FLEXIBLE_REASONS, HARD_REASONS, canTransition, newId } from "@qedi/shared";
import type { Db } from "../db";
import type { HoldGrant, OperationEvent, PaymentAuthority } from "./authority";
import { ProviderDeclined, ProviderUncertain } from "./provider";
import type { Provider, ProviderPayment } from "./provider";

export type Action = "hold" | "capture" | "release" | "refund";

// The part of the shared PaymentState that rails owns. "pending_approval" and "reserved"
// happen before the engine is called and belong to the authorization core.
export type RailPaymentState =
  | "submitting" | "unknown" | "held" | "captured" | "released" | "refunded" | "declined";

export interface Command {
  operationId: string;        // idempotency key of this one operation
  paymentId: string;          // pay_…: the authorized attempt
  cartId: string;
  cartHash: string;           // exact cart version
  merchantId: string;
  currency: "GEL";
  action: Action;
  amountTetri: number;        // integer tetri
}

export type OperationStatus = "accepted" | "declined" | "unknown";

export interface OperationResult {
  operationId: string;
  paymentId: string;
  action: Action;
  amountTetri: number;
  operationStatus: OperationStatus;
  /** Latest confirmed payment state. A lost capture or refund leaves this where it was. */
  state: RailPaymentState;
  heldTetri: number;
  capturedTetri: number;
  refundedTetri: number;
  detail: string | null;
  providerMode: "mock" | "sandbox";
  providerPaymentRef: string | null;
  /** True when this is the recorded result of an earlier call: no provider submission was made. */
  replayed: boolean;
}

export type EngineErrorCode =
  | "INVALID_COMMAND" | "NOT_AUTHORIZED" | "AUTHORIZATION_MISMATCH" | "IDEMPOTENCY_CONFLICT"
  | "CART_ALREADY_USED" | "PAYMENT_MISMATCH" | "UNRESOLVED_OPERATION" | "INVALID_TRANSITION"
  | "AMOUNT_EXCEEDS_HOLD" | "AMOUNT_EXCEEDS_REFUNDABLE" | "RELEASE_MUST_BE_FULL"
  | "OPERATION_UNKNOWN" | "PAYMENT_UNKNOWN" | "OPERATION_RESOLVED" | "EVIDENCE_UNAVAILABLE" | "EVIDENCE_OPEN";

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly reasons: string[];
  constructor(code: EngineErrorCode, reasons: string[] = []) {
    super(reasons.length ? `${code}: ${reasons.join(", ")}` : code);
    this.name = "EngineError";
    this.code = code;
    this.reasons = reasons;
  }
}

/** AuditEvent shape from AGENTS.md section 5, plus a local sequence number for the console feed. */
export interface RailEvent {
  seq: number;
  id: string;                 // evt_…
  at: string;
  kind: "payment.state";
  subject_id: string;         // pay_…
  reasons?: string[];         // shared ReasonCode values only
  data: Record<string, string | number | boolean | null>;   // allowlisted fields only
}

export interface OperationView {
  operation_id: string;
  action: Action;
  amount_tetri: number;
  status: "submitting" | OperationStatus;
  detail: string | null;
  source: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface PaymentView {
  payment_id: string;
  cart_id: string;
  cart_hash: string;
  merchant_id: string;
  customer_id: string;
  approval_id: string | null;
  currency: "GEL";
  authorized_tetri: number;
  held_tetri: number;
  captured_tetri: number;
  refunded_tetri: number;
  refundable_tetri: number;
  state: RailPaymentState;
  unresolved_operation: OperationView | null;
  provider: {
    mode: "mock" | "sandbox";
    label: "simulator" | "TBC";
    payment_ref: string | null;
    card_masked: string | null;
  };
  operations: OperationView[];
  created_at: string;
  updated_at: string;
}

type Param = string | number | null;
type Row = Record<string, unknown>;
// The part of a SQLite connection the engine uses, with rows typed as plain objects.
export interface Store {
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...args: Param[]): Row | undefined;
    all(...args: Param[]): Row[];
    run(...args: Param[]): unknown;
  };
}

/** The bank's better-sqlite3 connection as the engine's Store: same calls, rows are plain objects. */
export const storeOf = (db: Db): Store => db as unknown as Store;

export interface EngineOptions { now?: () => Date }

// Only shared ReasonCode values are attached to an event.
const REASON_CODES = new Set<string>([...HARD_REASONS, ...FLEXIBLE_REASONS]);

const ID = /^[A-Za-z0-9_.:-]{1,160}$/;
const PROVIDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ACTIONS: readonly Action[] = ["hold", "capture", "release", "refund"];
const MAX_TETRI = 100_000_000; // 1,000,000 GEL: far above any rule, far below float trouble

function normalize(input: Command): Command {
  // Only these eight fields are read. Anything else a caller attaches (authorized: true,
  // an approval id, free text) is dropped here and never reaches the provider.
  const { operationId, paymentId, cartId, cartHash, merchantId, currency, action, amountTetri } =
    (input ?? {}) as Command;
  const idsOk = [operationId, paymentId, cartId, cartHash, merchantId]
    .every(id => typeof id === "string" && ID.test(id));
  if (!idsOk || currency !== "GEL" || !ACTIONS.includes(action)
    || !Number.isSafeInteger(amountTetri) || amountTetri <= 0 || amountTetri > MAX_TETRI)
    throw new EngineError("INVALID_COMMAND");
  return Object.freeze({ operationId, paymentId, cartId, cartHash, merchantId, currency, action, amountTetri });
}

type Verdict =
  | { kind: "accepted" }
  | { kind: "declined"; detail: string }
  | { kind: "open"; detail: string };      // not yet decidable, not applied, or does not match

interface Outcome {
  status: OperationStatus;
  detail: string | null;
  source: string;
  snapshot?: ProviderPayment;
}

type Prepared =
  | { kind: "recorded"; result: OperationResult }
  | { kind: "refused"; reasons: string[] }
  | { kind: "dispatch"; grant: HoldGrant | undefined; providerPaymentId: string | null; heldTetri: number };

export class PaymentEngine {
  private db: Store;
  private provider: Provider;
  private authority: PaymentAuthority;
  private now: () => Date;
  private inflight = new Map<string, { request: string; promise: Promise<OperationResult> }>();
  private listeners = new Set<(event: RailEvent) => void>();
  private pending: RailEvent[] = [];
  private inTransaction = false;

  constructor(db: Store, provider: Provider, authority: PaymentAuthority, options: EngineOptions = {}) {
    this.db = db;
    this.provider = provider;
    this.authority = authority;
    this.now = options.now ?? (() => new Date());
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_payments (
        id TEXT PRIMARY KEY,
        cart TEXT NOT NULL UNIQUE,
        cart_hash TEXT NOT NULL UNIQUE,
        merchant TEXT NOT NULL,
        customer TEXT NOT NULL,
        approval TEXT,
        currency TEXT NOT NULL,
        authorized INTEGER NOT NULL,
        held INTEGER NOT NULL DEFAULT 0,
        captured INTEGER NOT NULL DEFAULT 0,
        refunded INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL,
        provider_mode TEXT NOT NULL,
        provider_payment_id TEXT UNIQUE,
        card_masked TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rail_operations (
        id TEXT PRIMARY KEY,
        payment TEXT NOT NULL REFERENCES rail_payments(id),
        action TEXT NOT NULL,
        amount INTEGER NOT NULL,
        request TEXT NOT NULL,
        status TEXT NOT NULL,           -- submitting | accepted | declined | unknown
        detail TEXT,                    -- decline code, or why the outcome is uncertain
        source TEXT,                    -- what evidence resolved it
        result TEXT,                    -- recorded result, returned to every repeat
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      -- At most one operation per payment may be in doubt at a time.
      CREATE UNIQUE INDEX IF NOT EXISTS rail_unresolved ON rail_operations(payment)
        WHERE status IN ('submitting', 'unknown');
      -- Outbox for the console feed. The bank's audit log reads it; rails never edits a row.
      CREATE TABLE IF NOT EXISTS rail_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
        reasons TEXT, data TEXT NOT NULL
      );
    `);
  }

  // ---------------------------------------------------------------- commands

  /** hold | capture | release | refund. Repeating an identical command returns the recorded result. */
  async apply(input: Command): Promise<OperationResult> {
    const c = normalize(input);
    const request = JSON.stringify(c);
    const running = this.inflight.get(c.operationId);
    if (running) {
      if (running.request !== request) throw this.reject(c, new EngineError("IDEMPOTENCY_CONFLICT"));
      return running.promise.then(result => ({ ...result, replayed: true }));
    }
    let prepared: Prepared;
    try {
      prepared = this.tx(() => this.prepare(c, request));
    } catch (error) {
      throw error instanceof EngineError ? this.reject(c, error) : error;
    }
    if (prepared.kind === "recorded") return prepared.result;
    if (prepared.kind === "refused") throw this.reject(c, new EngineError("NOT_AUTHORIZED", prepared.reasons));
    const promise = this.dispatch(c, prepared).finally(() => this.inflight.delete(c.operationId));
    this.inflight.set(c.operationId, { request, promise });
    return promise;
  }

  /**
   * Try to resolve an operation in doubt from provider evidence. Never submits anything.
   * `providerPaymentId` is for an analyst who found the payment at the provider by hand.
   */
  async reconcile(operationId: string, hint: { providerPaymentId?: string; reviewer?: string } = {}): Promise<OperationResult> {
    if (hint.reviewer !== undefined && !ID.test(hint.reviewer)) throw new EngineError("INVALID_COMMAND");
    const op = this.operation(operationId);
    if (!op) throw new EngineError("OPERATION_UNKNOWN");
    if (isResolved(op)) return this.recorded(op);
    if (this.inflight.has(operationId)) return this.live(op, true);
    const source = hint.reviewer ? "analyst_review" : "reconcile";
    const snapshot = await this.evidence(String(op.payment), hint.providerPaymentId);
    if (snapshot === "unavailable" || !snapshot) {
      return this.tx(() => this.finish(operationId, {
        status: "unknown", source, detail: snapshot ? "evidence_unavailable" : "no_provider_record",
      }));
    }
    return this.tx(() => {
      // A named analyst may vouch for a provider record that carries no reference of ours.
      // A record that names a different payment is never accepted, by anyone.
      const verdict = this.judge(this.operation(operationId)!, snapshot, hint.reviewer !== undefined);
      const outcome = outcomeOf(verdict, source, snapshot);
      if (hint.reviewer && outcome.status === "accepted") outcome.detail = `reviewed_by:${hint.reviewer}`;
      return this.finish(operationId, outcome);
    });
  }

  /**
   * An analyst closes an operation in doubt as "did not happen". Provider evidence is
   * consulted first: if the provider shows the operation applied, that wins. If the provider
   * has a record that is still being processed, or that is not what we sent, the operation
   * stays in doubt (EVIDENCE_OPEN): closing it would free the budget under a live payment.
   */
  async resolveByReview(operationId: string, review: { outcome: "declined"; reviewer: string }): Promise<OperationResult> {
    if (typeof review?.reviewer !== "string" || !ID.test(review.reviewer) || review.outcome !== "declined")
      throw new EngineError("INVALID_COMMAND");
    const op = this.operation(operationId);
    if (!op) throw new EngineError("OPERATION_UNKNOWN");
    if (isResolved(op)) throw new EngineError("OPERATION_RESOLVED");
    if (this.inflight.has(operationId)) throw new EngineError("UNRESOLVED_OPERATION");
    const snapshot = await this.evidence(String(op.payment));
    if (snapshot === "unavailable") throw new EngineError("EVIDENCE_UNAVAILABLE");
    return this.tx(() => {
      if (snapshot) {
        const verdict = this.judge(this.operation(operationId)!, snapshot);
        if (verdict.kind !== "open") return this.finish(operationId, outcomeOf(verdict, "reconcile", snapshot));
        // "Did not happen" needs the provider to agree: either it has no record of the payment,
        // or its final record shows this operation was not applied.
        if (verdict.detail !== "not_applied") throw new EngineError("EVIDENCE_OPEN", [verdict.detail]);
      }
      return this.finish(operationId, {
        status: "declined", detail: `reviewed_by:${review.reviewer}`, source: "analyst_review",
      });
    });
  }

  /**
   * Call once at startup, before serving requests. An operation that was being submitted
   * when the process stopped may or may not have reached the provider: it becomes "unknown".
   */
  recover(): OperationView[] {
    return this.tx(() => {
      const stuck = this.db.prepare("SELECT id FROM rail_operations WHERE status='submitting'").all();
      for (const row of stuck) {
        if (this.inflight.has(String(row.id))) continue;
        this.finish(String(row.id), { status: "unknown", detail: "crash_recovery", source: "recovery" });
      }
      return this.listUnresolved();
    });
  }

  /** Reconcile every operation in doubt, one at a time. Returns what each one looks like now. */
  async reconcileAll(): Promise<OperationResult[]> {
    const results: OperationResult[] = [];
    for (const op of this.listUnresolved()) results.push(await this.reconcile(op.operation_id));
    return results;
  }

  /**
   * A provider callback is a hint that something changed, nothing more. The provider's own
   * record is fetched and must match our payment reference, amount and currency.
   * Repeats and late notifications change nothing.
   */
  async notify(providerPaymentId: unknown): Promise<{ matched: boolean; applied: boolean; paymentId: string | null }> {
    const nothing = { matched: false, applied: false, paymentId: null };
    if (typeof providerPaymentId !== "string" || !PROVIDER_ID.test(providerPaymentId)) return nothing;
    let snapshot: ProviderPayment | undefined;
    try {
      snapshot = await this.provider.details(providerPaymentId);
    } catch {
      return nothing;       // no evidence, no change; reconcile() can try again later
    }
    if (!snapshot || snapshot.providerPaymentId !== providerPaymentId) return nothing;
    const evidence = snapshot;
    return this.tx(() => {
      let p = this.db.prepare("SELECT * FROM rail_payments WHERE provider_payment_id=?").get(providerPaymentId);
      if (!p && evidence.merchantReference && ID.test(evidence.merchantReference)) {
        // The hold response was lost, so we never learned the provider id. The provider's
        // record names our payment; accept that only for a payment with no provider id yet.
        const candidate = this.payment(evidence.merchantReference);
        if (candidate && candidate.provider_payment_id === null) p = candidate;
      }
      if (!p) return nothing;
      const paymentId = String(p.id);
      const op = this.unresolved(paymentId);
      if (!op) {
        const drift = driftOf(p, evidence);
        if (drift) this.journal(paymentId, { source: "callback", note: "provider_record_differs", detail: drift });
        return { matched: true, applied: false, paymentId };
      }
      const verdict = this.judge(op, evidence);
      if (verdict.kind === "open") {
        this.journal(paymentId, { source: "callback", note: "evidence_not_conclusive", detail: verdict.detail,
          operation_id: String(op.id) });
        return { matched: true, applied: false, paymentId };
      }
      this.finish(String(op.id), outcomeOf(verdict, "callback", evidence));
      return { matched: true, applied: true, paymentId };
    });
  }

  // ---------------------------------------------------------------- read model

  getPayment(paymentId: string): PaymentView | undefined {
    const p = this.payment(paymentId);
    if (!p) return undefined;
    const operations = this.db.prepare("SELECT * FROM rail_operations WHERE payment=? ORDER BY rowid").all(paymentId)
      .map(operationView);
    const captured = Number(p.captured), refunded = Number(p.refunded);
    return {
      payment_id: String(p.id), cart_id: String(p.cart), cart_hash: String(p.cart_hash),
      merchant_id: String(p.merchant), customer_id: String(p.customer),
      approval_id: p.approval === null ? null : String(p.approval),
      currency: "GEL",
      authorized_tetri: Number(p.authorized), held_tetri: Number(p.held),
      captured_tetri: captured, refunded_tetri: refunded, refundable_tetri: captured - refunded,
      state: p.state as RailPaymentState,
      unresolved_operation: operations.find(o => o.status === "submitting" || o.status === "unknown") ?? null,
      provider: {
        mode: p.provider_mode as "mock" | "sandbox",
        label: p.provider_mode === "mock" ? "simulator" : "TBC",
        payment_ref: p.provider_payment_id === null ? null : String(p.provider_payment_id),
        card_masked: p.card_masked === null ? null : String(p.card_masked),
      },
      operations,
      created_at: String(p.created_at), updated_at: String(p.updated_at),
    };
  }

  getOperation(operationId: string): OperationResult | undefined {
    const op = this.operation(operationId);
    return op ? (isResolved(op) ? this.recorded(op) : this.live(op, true)) : undefined;
  }

  listUnresolved(): OperationView[] {
    return this.db.prepare("SELECT * FROM rail_operations WHERE status IN ('submitting','unknown') ORDER BY rowid")
      .all().map(operationView);
  }

  /** Events after `seq`, oldest first. Pass a payment id to get one order's history. */
  eventsSince(seq = 0, paymentId?: string): RailEvent[] {
    const rows = paymentId
      ? this.db.prepare("SELECT * FROM rail_events WHERE seq>? AND subject=? ORDER BY seq").all(seq, paymentId)
      : this.db.prepare("SELECT * FROM rail_events WHERE seq>? ORDER BY seq").all(seq);
    return rows.map(eventOf);
  }

  /** Live events, delivered after the transaction that produced them has committed. */
  subscribe(listener: (event: RailEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  // ---------------------------------------------------------------- internals

  private tx<T>(fn: () => T): T {
    if (this.inTransaction) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.inTransaction = true;
    this.pending = [];
    let result: T;
    try {
      result = fn();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      this.pending = [];
      throw error;
    } finally {
      this.inTransaction = false;
    }
    const committed = this.pending;
    this.pending = [];
    for (const event of committed)
      for (const listener of this.listeners) {
        try { listener(event); } catch { /* a broken subscriber must not break a payment */ }
      }
    return result;
  }

  private payment(id: string) {
    return this.db.prepare("SELECT * FROM rail_payments WHERE id=?").get(id);
  }

  private operation(id: string) {
    return this.db.prepare("SELECT * FROM rail_operations WHERE id=?").get(id);
  }

  private unresolved(paymentId: string) {
    return this.db.prepare(
      "SELECT * FROM rail_operations WHERE payment=? AND status IN ('submitting','unknown')").get(paymentId);
  }

  /** Runs in a transaction. Validates, asks the authority, and stores the operation before dispatch. */
  private prepare(c: Command, request: string): Prepared {
    const previous = this.operation(c.operationId);
    if (previous) {
      if (previous.request !== request) throw new EngineError("IDEMPOTENCY_CONFLICT");
      return { kind: "recorded", result: isResolved(previous) ? this.recorded(previous) : this.live(previous, true) };
    }
    const at = this.now().toISOString();
    const p = this.payment(c.paymentId);
    let grant: HoldGrant | undefined;
    if (c.action === "hold") {
      // A cart pays once. A second operation id, or a second payment id, cannot charge it again.
      if (p || this.db.prepare("SELECT id FROM rail_payments WHERE cart=? OR cart_hash=?").get(c.cartId, c.cartHash))
        throw new EngineError("CART_ALREADY_USED");
      const claim = this.authority.claimHold({ paymentId: c.paymentId, operationId: c.operationId, now: at });
      if (!claim.ok) return { kind: "refused", reasons: claim.reasons };
      grant = claim.grant;
      const differs = (["paymentId", "cartId", "cartHash", "merchantId", "currency", "amountTetri"] as const)
        .filter(field => grant![field] !== c[field]);
      // Throwing rolls back the authority's claim too: the reservation stays unconsumed.
      if (differs.length) throw new EngineError("AUTHORIZATION_MISMATCH", differs);
      if (!(Date.parse(grant.expiresAt) > Date.parse(at))) throw new EngineError("NOT_AUTHORIZED", ["CART_EXPIRED"]);
      if (typeof grant.fundingRef !== "string" || !grant.fundingRef) throw new EngineError("NOT_AUTHORIZED", ["INTERNAL"]);
      this.db.prepare(`INSERT INTO rail_payments
        (id, cart, cart_hash, merchant, customer, approval, currency, authorized, state, provider_mode, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?, 'submitting', ?,?,?)`)
        .run(c.paymentId, c.cartId, c.cartHash, c.merchantId, grant.customerId, grant.approvalId ?? null,
          c.currency, c.amountTetri, this.provider.info.mode, at, at);
    } else {
      if (!p) throw new EngineError("PAYMENT_UNKNOWN");
      if (p.cart !== c.cartId || p.cart_hash !== c.cartHash || p.merchant !== c.merchantId || p.currency !== c.currency)
        throw new EngineError("PAYMENT_MISMATCH");
      if (this.unresolved(c.paymentId)) throw new EngineError("UNRESOLVED_OPERATION");
      const state = p.state as RailPaymentState;
      const held = Number(p.held), captured = Number(p.captured), refunded = Number(p.refunded);
      if (c.action === "capture") {
        if (state !== "held") throw new EngineError("INVALID_TRANSITION", [`${state}->captured`]);
        if (c.amountTetri > held) throw new EngineError("AMOUNT_EXCEEDS_HOLD");
      } else if (c.action === "release") {
        if (state !== "held") throw new EngineError("INVALID_TRANSITION", [`${state}->released`]);
        // TBC cannot partially cancel a pre-authorisation; capture less instead.
        if (c.amountTetri !== held) throw new EngineError("RELEASE_MUST_BE_FULL");
      } else {
        if (state !== "captured" && state !== "refunded") throw new EngineError("INVALID_TRANSITION", [`${state}->refunded`]);
        if (c.amountTetri > captured - refunded) throw new EngineError("AMOUNT_EXCEEDS_REFUNDABLE");
      }
      const claim = this.authority.claimFollowUp({
        action: c.action, paymentId: c.paymentId, operationId: c.operationId, amountTetri: c.amountTetri, now: at });
      if (!claim.ok) return { kind: "refused", reasons: claim.reasons };
    }
    this.db.prepare(`INSERT INTO rail_operations (id, payment, action, amount, request, status, created_at)
      VALUES (?,?,?,?,?, 'submitting', ?)`).run(c.operationId, c.paymentId, c.action, c.amountTetri, request, at);
    return {
      kind: "dispatch", grant,
      providerPaymentId: p && p.provider_payment_id !== null ? String(p.provider_payment_id) : null,
      heldTetri: p ? Number(p.held) : 0,
    };
  }

  /** Outside any transaction: one provider submission, then the provider's own record as evidence. */
  private async dispatch(c: Command, prepared: Extract<Prepared, { kind: "dispatch" }>): Promise<OperationResult> {
    let outcome: Outcome | undefined;
    let snapshot: ProviderPayment | undefined;
    try {
      let providerPaymentId = prepared.providerPaymentId;
      if (c.action === "hold") {
        const response = await this.provider.hold({
          paymentId: c.paymentId, amountTetri: c.amountTetri, currency: c.currency,
          fundingRef: prepared.grant!.fundingRef });
        if (!PROVIDER_ID.test(response.providerPaymentId)) throw new ProviderUncertain("bad_provider_payment_id");
        providerPaymentId = response.providerPaymentId;
        // Remember the provider id at once, so a failure below can still be reconciled by id.
        this.tx(() => this.db.prepare(
          "UPDATE rail_payments SET provider_payment_id=? WHERE id=? AND provider_payment_id IS NULL")
          .run(response.providerPaymentId, c.paymentId));
      } else if (!providerPaymentId) {
        throw new ProviderDeclined("not_submitted:no_provider_payment_id");
      } else if (c.action === "capture") {
        await this.provider.capture(providerPaymentId, c.amountTetri);
      } else {
        await this.provider.cancel(providerPaymentId, c.amountTetri);
      }
      try {
        snapshot = await this.provider.details(providerPaymentId);
      } catch { /* the call went through but could not be verified */ }
      if (!snapshot) outcome = { status: "unknown", detail: "verification_unavailable", source: "provider_response" };
    } catch (error) {
      outcome = error instanceof ProviderDeclined
        ? { status: "declined", detail: error.code, source: "provider_response" }
        : { status: "unknown", source: "provider_response",
            detail: error instanceof ProviderUncertain ? error.reason : "provider_call_failed" };
    }
    // The provider's own record, not the response to our call, decides the outcome.
    const result = this.tx(() => this.finish(c.operationId, outcome
      ?? outcomeOf(this.judge(this.operation(c.operationId)!, snapshot!), "provider_response", snapshot!)));
    return { ...result, replayed: false };
  }

  /** Provider evidence for a payment: by provider id when known, else by simulator-only lookup. */
  private async evidence(paymentId: string, hintedId?: string): Promise<ProviderPayment | undefined | "unavailable"> {
    const p = this.payment(paymentId)!;
    const known = p.provider_payment_id === null ? undefined : String(p.provider_payment_id);
    const id = known ?? (hintedId && PROVIDER_ID.test(hintedId) ? hintedId : undefined);
    try {
      if (id) return await this.provider.details(id);
      if (this.provider.info.lookupByMerchantReference && this.provider.findByMerchantReference)
        return await this.provider.findByMerchantReference(paymentId);
      return undefined;     // the provider offers no way to find it: stays unknown for review
    } catch {
      return "unavailable";
    }
  }

  /** Does the provider's record prove what this operation did? Exact matching, or it stays open. */
  private judge(op: Row, snapshot: ProviderPayment, reviewed = false): Verdict {
    const p = this.payment(String(op.payment))!;
    const amount = Number(op.amount);
    // The record must name our payment. One exception, for a provider that echoes no reference:
    // a named analyst may vouch for the record whose id we stored from our own hold request.
    // An id supplied by hand is not enough: it could be another hold of the same amount.
    const ownId = p.provider_payment_id !== null && p.provider_payment_id === snapshot.providerPaymentId;
    if (snapshot.merchantReference !== p.id && !(reviewed && ownId && snapshot.merchantReference === undefined))
      return { kind: "open", detail: "reference_mismatch" };
    if (snapshot.currency !== p.currency) return { kind: "open", detail: "currency_mismatch" };
    if (p.provider_payment_id !== null && p.provider_payment_id !== snapshot.providerPaymentId)
      return { kind: "open", detail: "provider_payment_id_mismatch" };
    const owner = this.db.prepare("SELECT id FROM rail_payments WHERE provider_payment_id=?").get(snapshot.providerPaymentId);
    if (owner && owner.id !== p.id) return { kind: "open", detail: "provider_payment_id_in_use" };
    switch (op.action as Action) {
      case "hold":
        if (snapshot.amountTetri !== Number(p.authorized)) return { kind: "open", detail: "amount_mismatch" };
        if (snapshot.status === "held" && snapshot.preAuth !== false) return { kind: "accepted" };
        if (snapshot.status === "failed" || snapshot.status === "expired")
          return { kind: "declined", detail: snapshot.resultCode ?? snapshot.status };
        return { kind: "open", detail: `provider_status:${snapshot.status}` };
      case "capture":
        if (snapshot.status === "succeeded")
          return snapshot.confirmedTetri === amount ? { kind: "accepted" } : { kind: "open", detail: "amount_mismatch" };
        return { kind: "open", detail: snapshot.status === "held" ? "not_applied" : `provider_status:${snapshot.status}` };
      case "release":
        // A release is the whole hold (RELEASE_MUST_BE_FULL), so the provider must have returned all of it.
        if (snapshot.status === "returned")
          return snapshot.returnedTetri === amount ? { kind: "accepted" } : { kind: "open", detail: "amount_mismatch" };
        return { kind: "open", detail: snapshot.status === "held" ? "not_applied" : `provider_status:${snapshot.status}` };
      case "refund": {
        const before = Number(p.refunded);
        const settled = snapshot.status === "returned" || snapshot.status === "partially_returned";
        if (settled && snapshot.returnedTetri === before + amount) return { kind: "accepted" };
        // "Not applied" is a conclusion only from a final record. While the provider is still
        // processing the cancel, an unchanged returned amount proves nothing.
        if ((settled || snapshot.status === "succeeded") && snapshot.returnedTetri === before)
          return { kind: "open", detail: "not_applied" };
        return { kind: "open", detail: settled ? "amount_mismatch" : `provider_status:${snapshot.status}` };
      }
    }
  }

  /** Runs in a transaction. Applies an outcome once; a resolved operation is never changed. */
  private finish(operationId: string, outcome: Outcome): OperationResult {
    const op = this.operation(operationId)!;
    if (isResolved(op)) return this.recorded(op);
    const p = this.payment(String(op.payment))!;
    const paymentId = String(p.id);
    const action = op.action as Action;
    const amount = Number(op.amount);
    const at = this.now().toISOString();
    let state = p.state as RailPaymentState;
    let held = Number(p.held), captured = Number(p.captured), refunded = Number(p.refunded);

    if (outcome.status === "unknown") {
      if (op.status === "unknown") {
        // Still in doubt: note the latest reason, tell nobody twice, change nothing else.
        this.db.prepare("UPDATE rail_operations SET detail=?, source=? WHERE id=?")
          .run(outcome.detail, outcome.source, operationId);
        return this.live(this.operation(operationId)!, false);
      }
      if (action === "hold") state = move(state, "unknown");
      this.db.prepare("UPDATE rail_operations SET status='unknown', detail=?, source=? WHERE id=?")
        .run(outcome.detail, outcome.source, operationId);
    } else {
      if (outcome.status === "accepted") {
        // `held` is what is blocked on the card right now, so it drops to 0 once the hold
        // is captured (the provider returns any remainder) or released.
        if (action === "hold") { state = move(state, "held"); held = Number(p.authorized); }
        if (action === "capture") { state = move(state, "captured"); captured = amount; held = 0; }
        if (action === "release") { state = move(state, "released"); held = 0; }
        if (action === "refund") { state = move(state, "refunded"); refunded += amount; }
      } else if (action === "hold") {
        state = move(state, "declined");
      }
      // A declined capture, release or refund leaves the payment where it was: a failed
      // refund is a failed refund, not a failed purchase.
    }
    const snapshot = outcome.snapshot;
    this.db.prepare(`UPDATE rail_payments SET state=?, held=?, captured=?, refunded=?, updated_at=?,
      provider_payment_id=COALESCE(provider_payment_id, ?), card_masked=COALESCE(?, card_masked) WHERE id=?`)
      .run(state, held, captured, refunded, at, snapshot?.providerPaymentId ?? null, snapshot?.cardMask ?? null, paymentId);
    const fresh = this.payment(paymentId)!;
    const result: OperationResult = {
      operationId, paymentId, action, amountTetri: amount, operationStatus: outcome.status, state,
      heldTetri: held, capturedTetri: captured, refundedTetri: refunded, detail: outcome.detail,
      providerMode: fresh.provider_mode as "mock" | "sandbox",
      providerPaymentRef: fresh.provider_payment_id === null ? null : String(fresh.provider_payment_id),
      replayed: false,
    };
    if (outcome.status !== "unknown")
      this.db.prepare("UPDATE rail_operations SET status=?, detail=?, source=?, result=?, resolved_at=? WHERE id=?")
        .run(outcome.status, outcome.detail, outcome.source, JSON.stringify(result), at, operationId);
    const event: OperationEvent = {
      operationId, paymentId, action, amountTetri: amount, status: outcome.status, paymentState: state,
      heldTetri: held, capturedTetri: captured, refundedTetri: refunded, providerMode: result.providerMode,
      providerPaymentRef: result.providerPaymentRef, detail: outcome.detail, source: outcome.source, at,
    };
    this.authority.onOperation(event);
    this.journal(paymentId, {
      action, operation_id: operationId, operation_status: outcome.status, state, amount_tetri: amount,
      held_tetri: held, captured_tetri: captured, refunded_tetri: refunded, detail: outcome.detail,
      source: outcome.source, provider_payment_ref: result.providerPaymentRef,
    }, outcome.status === "declined" && action === "hold" ? ["PAYMENT_DECLINED"] : undefined);
    return result;
  }

  /** The recorded result of a resolved operation, exactly as first returned. */
  private recorded(op: Row): OperationResult {
    return { ...(JSON.parse(String(op.result)) as OperationResult), replayed: true };
  }

  /** The current picture of an operation that is still in doubt. */
  private live(op: Row, replayed: boolean): OperationResult {
    const p = this.payment(String(op.payment))!;
    return {
      operationId: String(op.id), paymentId: String(p.id), action: op.action as Action,
      amountTetri: Number(op.amount), operationStatus: "unknown", state: p.state as RailPaymentState,
      heldTetri: Number(p.held), capturedTetri: Number(p.captured), refundedTetri: Number(p.refunded),
      detail: op.status === "submitting" ? "in_flight" : (op.detail === null ? null : String(op.detail)),
      providerMode: p.provider_mode as "mock" | "sandbox",
      providerPaymentRef: p.provider_payment_id === null ? null : String(p.provider_payment_id),
      replayed,
    };
  }

  /** Records a refused command as an audit event (outside the rolled-back transaction) and returns the error. */
  private reject(c: Command, error: EngineError): EngineError {
    try {
      this.tx(() => this.journal(c.paymentId, {
        action: c.action, operation_id: c.operationId, amount_tetri: c.amountTetri,
        rejected: true, error: error.code, detail: error.reasons.join(",") || null,
      }, [...error.reasons, error.code].filter(reason => REASON_CODES.has(reason))));
    } catch { /* the refusal itself must reach the caller */ }
    return error;
  }

  private journal(paymentId: string, data: RailEvent["data"], reasons?: string[]): void {
    const info = this.provider.info;
    const event: RailEvent = {
      seq: 0, id: newId("evt"), at: this.now().toISOString(), kind: "payment.state", subject_id: paymentId,
      ...(reasons && reasons.length ? { reasons } : {}),
      data: { ...data, provider: info.label, provider_mode: info.mode },
    };
    this.db.prepare("INSERT INTO rail_events (id, at, kind, subject, reasons, data) VALUES (?,?,?,?,?,?)")
      .run(event.id, event.at, event.kind, paymentId, event.reasons ? JSON.stringify(event.reasons) : null,
        JSON.stringify(event.data));
    event.seq = Number(this.db.prepare("SELECT MAX(seq) AS seq FROM rail_events").get()!.seq);
    this.pending.push(event);
  }
}

function isResolved(op: Row): boolean {
  return op.status === "accepted" || op.status === "declined";
}

function move(from: RailPaymentState, to: RailPaymentState): RailPaymentState {
  if (!canTransition(from, to)) throw new EngineError("INVALID_TRANSITION", [`${from}->${to}`]);
  return to;
}

function outcomeOf(verdict: Verdict, source: string, snapshot: ProviderPayment): Outcome {
  if (verdict.kind === "accepted") return { status: "accepted", detail: null, source, snapshot };
  if (verdict.kind === "declined") return { status: "declined", detail: verdict.detail, source, snapshot };
  return { status: "unknown", detail: verdict.detail, source };
}

/** With no operation in doubt, does the provider's record still agree with ours? */
function driftOf(p: Row, snapshot: ProviderPayment): string | null {
  const agrees: Record<RailPaymentState, boolean> = {
    submitting: true,
    unknown: true,
    held: snapshot.status === "held",
    captured: snapshot.status === "succeeded" && snapshot.confirmedTetri === Number(p.captured),
    released: snapshot.status === "returned",
    refunded: (snapshot.status === "returned" || snapshot.status === "partially_returned")
      && snapshot.returnedTetri === Number(p.refunded),
    declined: snapshot.status === "failed" || snapshot.status === "expired",
  };
  return agrees[p.state as RailPaymentState] ? null : `ours:${String(p.state)} provider:${snapshot.status}`;
}

function operationView(op: Row): OperationView {
  return {
    operation_id: String(op.id), action: op.action as Action, amount_tetri: Number(op.amount),
    status: op.status as OperationView["status"],
    detail: op.detail === null ? null : String(op.detail),
    source: op.source === null ? null : String(op.source),
    created_at: String(op.created_at),
    resolved_at: op.resolved_at === null ? null : String(op.resolved_at),
  };
}

function eventOf(row: Row): RailEvent {
  return {
    seq: Number(row.seq), id: String(row.id), at: String(row.at), kind: "payment.state",
    subject_id: String(row.subject),
    ...(row.reasons === null ? {} : { reasons: JSON.parse(String(row.reasons)) as string[] }),
    data: JSON.parse(String(row.data)) as RailEvent["data"],
  };
}
