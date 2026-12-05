// Internal bank API. The caller owns authenticated consent, cart validation,
// budget reservation and analyst approval for refunds. Never expose apply to agents.
export type Action = "hold" | "capture" | "release" | "refund";
export type PaymentState = "held" | "captured" | "released" | "refunded" | "declined";
export interface Command {
  operationId: string;
  paymentId: string;
  cartId: string;
  merchantId: string;
  currency: "GEL";
  action: Action;
  amountTetri: number;
}
export interface Evidence extends Command {
  outcome: "accepted" | "declined";
}
export interface Rail {
  execute(command: Readonly<Command>): Promise<Evidence>;
  // Only return provider-verified evidence bound to the exact operation.
  // A missing reference or unsupported lookup must leave the operation unknown.
  lookup(command: Readonly<Command>): Promise<Evidence | undefined>;
}
type Row = Record<string, unknown>;
// Supported by the bank's better-sqlite3 connection and Node's test DatabaseSync.
export interface Store {
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...args: (string | number)[]): Row | undefined;
    run(...args: (string | number)[]): unknown;
  };
}
interface Result {
  paymentId: string;
  operationId: string;
  state: PaymentState | "unknown";
  capturedTetri: number;
  refundedTetri: number;
  operationStatus: "accepted" | "declined" | "unknown";
}

function transaction<T>(db: Store, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function normalize(input: Command): Command {
  const { operationId, paymentId, cartId, merchantId, currency, action, amountTetri } = input;
  if (![operationId, paymentId, cartId, merchantId].every(
    id => typeof id === "string" && id.trim().length > 0 && id.length <= 160
  ) || currency !== "GEL" || !["hold", "capture", "release", "refund"].includes(action)
    || !Number.isSafeInteger(amountTetri) || amountTetri <= 0) throw new Error("INVALID_COMMAND");
  return Object.freeze({ operationId, paymentId, cartId, merchantId, currency, action, amountTetri });
}

export class PaymentEngine {
  private db: Store;
  private rail: Rail;
  constructor(db: Store, rail: Rail) {
    this.db = db;
    this.rail = rail;
    db.exec(`
      CREATE TABLE IF NOT EXISTS rail_payments (
        id TEXT PRIMARY KEY, cart TEXT NOT NULL UNIQUE, merchant TEXT NOT NULL,
        held INTEGER NOT NULL, captured INTEGER NOT NULL DEFAULT 0,
        refunded INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rail_operations (
        id TEXT PRIMARY KEY, payment TEXT NOT NULL, request TEXT NOT NULL, result TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS rail_unresolved ON rail_operations(payment)
        WHERE result IS NULL;
    `);
  }

  private payment(id: string) {
    return this.db.prepare("SELECT * FROM rail_payments WHERE id=?").get(id);
  }

  private operation(id: string) {
    return this.db.prepare("SELECT * FROM rail_operations WHERE id=?").get(id);
  }

  private unknown(c: Command): Result {
    const p = this.payment(c.paymentId)!;
    return { paymentId: c.paymentId, operationId: c.operationId, state: "unknown",
      capturedTetri: Number(p.captured), refundedTetri: Number(p.refunded), operationStatus: "unknown" };
  }

  private reserve(c: Command): Result | undefined {
    const request = JSON.stringify(c);
    const previous = this.operation(c.operationId);
    if (previous) {
      if (previous.request !== request) throw new Error("IDEMPOTENCY_CONFLICT");
      return previous.result ? JSON.parse(String(previous.result)) : this.unknown(c);
    }
    const p = this.payment(c.paymentId);
    if (c.action === "hold") {
      if (p || this.db.prepare("SELECT id FROM rail_payments WHERE cart=?").get(c.cartId))
        throw new Error("CART_ALREADY_USED");
      this.db.prepare("INSERT INTO rail_payments(id, cart, merchant, held, state) VALUES(?,?,?,?, 'submitting')")
        .run(c.paymentId, c.cartId, c.merchantId, c.amountTetri);
    } else {
      if (!p || p.cart !== c.cartId || p.merchant !== c.merchantId) throw new Error("PAYMENT_MISMATCH");
      if (this.db.prepare("SELECT id FROM rail_operations WHERE payment=? AND result IS NULL").get(c.paymentId))
        throw new Error("UNRESOLVED_OPERATION");
      const valid = c.action === "refund"
        ? (p.state === "captured" || p.state === "refunded") && c.amountTetri <= Number(p.captured) - Number(p.refunded)
        : p.state === "held" && (c.action === "capture" ? c.amountTetri <= Number(p.held) : c.amountTetri === p.held);
      if (!valid) throw new Error("INVALID_TRANSITION_OR_AMOUNT");
    }
    this.db.prepare("INSERT INTO rail_operations(id,payment,request) VALUES(?,?,?)").run(c.operationId,c.paymentId,request);
  }

  private finish(c: Command, evidence?: Evidence): Result {
    const previous = this.operation(c.operationId)!;
    if (previous.result) return JSON.parse(String(previous.result));
    if (!evidence || !Object.entries(c).every(([key, value]) => evidence[key as keyof Command] === value)
      || !["accepted", "declined"].includes(evidence.outcome)) return this.unknown(c);
    const p = this.payment(c.paymentId)!;
    let state = p.state as PaymentState;
    let captured = Number(p.captured);
    let refunded = Number(p.refunded);
    if (evidence.outcome === "accepted") {
      const next: Record<Action, PaymentState> = { hold: "held", capture: "captured", release: "released", refund: "refunded" };
      state = next[c.action];
      if (c.action === "capture") captured = c.amountTetri;
      if (c.action === "refund") refunded += c.amountTetri;
    } else if (c.action === "hold") state = "declined";
    const result: Result = { paymentId: c.paymentId, operationId: c.operationId, state,
      capturedTetri: captured, refundedTetri: refunded, operationStatus: evidence.outcome };
    this.db.prepare("UPDATE rail_payments SET state=?, captured=?, refunded=? WHERE id=?")
      .run(state,captured,refunded,c.paymentId);
    this.db.prepare("UPDATE rail_operations SET result=? WHERE id=?").run(JSON.stringify(result),c.operationId);
    return result;
  }

  async apply(input: Command): Promise<Result> {
    const c = normalize(input);
    const cached = transaction(this.db, () => this.reserve(c));
    if (cached) return cached;
    let evidence: Evidence | undefined;
    try { evidence = await this.rail.execute(c); } catch { /* uncertain after dispatch */ }
    return transaction(this.db, () => this.finish(c,evidence));
  }

  async reconcile(operationId: string): Promise<Result> {
    const op = this.operation(operationId);
    if (!op) throw new Error("OPERATION_UNKNOWN");
    if (op.result) return JSON.parse(String(op.result));
    const c = normalize(JSON.parse(String(op.request)));
    let evidence: Evidence | undefined;
    try { evidence = await this.rail.lookup(c); } catch { /* keep pending */ }
    return transaction(this.db, () => this.finish(c,evidence));
  }
}
