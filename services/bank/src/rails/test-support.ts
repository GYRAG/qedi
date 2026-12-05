// Test helpers only. Every test gets its own simulator on a free local port and its own
// database (the bank's openDb), so tests never share state and never touch a real provider.
import { openDb } from "../db";
import type { HoldGrant, OperationEvent, PaymentAuthority, Refusal } from "./authority";
import { MOCK_SAVED_CARD, startMockTbc } from "./tbc-simulator";
import type { MockTbcOptions } from "./tbc-simulator";
import { PaymentEngine, storeOf } from "./payment-engine";
import type { Command, Store } from "./payment-engine";
import type { Provider } from "./provider";

// MOCK: TestAuthority stands in for the bank's authorization core in the engine's tests.
// Real: the bank (../bank.ts), which reaches the provider through rail.ts instead.
/**
 * A minimal authority for engine tests: it grants exactly what a test registered and
 * nothing else. Its state lives in the same database as the engine's, so a rolled-back
 * engine transaction rolls its claims back too, as the port requires.
 */
export class TestAuthority implements PaymentAuthority {
  readonly events: OperationEvent[] = [];
  private db: Store;

  constructor(db: Store) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS ta_grants (payment TEXT PRIMARY KEY, grant_json TEXT NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS ta_refunds (payment TEXT NOT NULL, amount INTEGER NOT NULL, operation TEXT);
    `);
  }

  /** Authorize the hold a command describes, or a variation of it. */
  allow(command: Command, overrides: Partial<HoldGrant> = {}): void {
    const grant: HoldGrant = {
      paymentId: command.paymentId, customerId: "cus_demo", keyId: "key_test", cartId: command.cartId,
      cartHash: command.cartHash, merchantId: command.merchantId, currency: "GEL", amountTetri: command.amountTetri,
      expiresAt: new Date(Date.now() + 600_000).toISOString(), fundingRef: MOCK_SAVED_CARD.recId, ...overrides,
    };
    this.db.prepare("INSERT OR REPLACE INTO ta_grants (payment, grant_json) VALUES (?,?)").run(grant.paymentId, JSON.stringify(grant));
  }

  revoke(paymentId: string): void {
    this.db.prepare("UPDATE ta_grants SET revoked=1 WHERE payment=?").run(paymentId);
  }

  /** An analyst's confirmation of one refund amount on one payment. */
  allowRefund(paymentId: string, amountTetri: number): void {
    this.db.prepare("INSERT INTO ta_refunds (payment, amount) VALUES (?,?)").run(paymentId, amountTetri);
  }

  claimHold(query: { paymentId: string }): { ok: true; grant: HoldGrant } | Refusal {
    const row = this.db.prepare("SELECT * FROM ta_grants WHERE payment=?").get(query.paymentId);
    if (!row || row.claimed) return { ok: false, reasons: ["NO_AUTHORIZATION"] };
    if (row.revoked) return { ok: false, reasons: ["KEY_REVOKED"] };
    this.db.prepare("UPDATE ta_grants SET claimed=1 WHERE payment=?").run(query.paymentId);
    return { ok: true, grant: JSON.parse(String(row.grant_json)) as HoldGrant };
  }

  claimFollowUp(query: { action: string; paymentId: string; operationId: string; amountTetri: number }): { ok: true } | Refusal {
    if (query.action !== "refund") return { ok: true };
    const row = this.db.prepare("SELECT rowid AS id FROM ta_refunds WHERE payment=? AND amount=? AND operation IS NULL LIMIT 1")
      .get(query.paymentId, query.amountTetri);
    if (!row) return { ok: false, reasons: ["REFUND_NOT_CONFIRMED"] };
    this.db.prepare("UPDATE ta_refunds SET operation=? WHERE rowid=?").run(query.operationId, Number(row.id));
    return { ok: true };
  }

  onOperation(event: OperationEvent): void {
    this.events.push(event);
  }

  /** The statuses reported for one operation, in order. */
  statuses(operationId: string): string[] {
    return this.events.filter(event => event.operationId === operationId).map(event => event.status);
  }
}

interface TestContext { after(fn: () => void | Promise<void>): void }

export interface SetupOptions {
  file?: string;
  sim?: MockTbcOptions;
  timeoutMs?: number;
  /** Replace the provider the engine uses, for example with a TBC-like client that has no lookup. */
  provider?: (simulatorUrl: string) => Provider;
}

export async function setup(t: TestContext, options: SetupOptions = {}) {
  const mock = await startMockTbc({ ...options.sim, ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
  const connection = openDb(options.file ?? ":memory:");
  const db = storeOf(connection);
  const authority = new TestAuthority(db);
  const provider = options.provider ? options.provider(mock.url) : mock.provider;
  const engine = new PaymentEngine(db, provider, authority);
  t.after(async () => {
    connection.close();
    await mock.close();
  });
  return { engine, sim: mock.sim, provider, authority, db, url: mock.url };
}

export function holdCommand(n: number | string = 1, amountTetri = 9600): Command {
  return {
    operationId: `hold_${n}`, action: "hold", paymentId: `pay_${n}`, cartId: `cart_${n}`, cartHash: `hash_${n}`,
    merchantId: "shop_a", currency: "GEL", amountTetri,
  };
}

export function followUp(hold: Command, action: "capture" | "release" | "refund", operationId: string, amountTetri = hold.amountTetri): Command {
  return { ...hold, action, operationId, amountTetri };
}
