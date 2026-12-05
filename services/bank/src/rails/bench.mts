// Measures the engine's own share of one payment, so it is not confused with bank or model time.
//
//   node --disable-warning=ExperimentalWarning services/bank/src/rails/bench.mts [samples]
//
// Operation measured: engine.apply(hold) for one authorized order on a fresh payment, start to
// verified "held". That is two SQLite write transactions (dispatch record, verified result), one
// authority claim (TestAuthority, same connection) and two provider calls (hold, details).
// Warm-up runs are discarded. No TBC host and no model is contacted in any row.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { MOCK_SAVED_CARD, startMockTbc } from "./mock-tbc.mts";
import { PaymentEngine } from "./payment-engine.mts";
import type { HoldRequest, Provider, ProviderPayment } from "./provider.mts";
import { TestAuthority, holdCommand } from "./test-support.mts";

const SAMPLES = Math.max(10, Number(process.argv[2]) || 300);
const WARM_UP = Math.max(5, Math.round(SAMPLES / 10));

/** In-process provider: answers at once, so the row shows engine + SQLite time only. */
function instantProvider(): Provider {
  const payments = new Map<string, ProviderPayment>();
  return {
    info: { mode: "mock", label: "simulator", lookupByMerchantReference: false },
    async hold(request: HoldRequest) {
      const payment: ProviderPayment = {
        providerPaymentId: `bench${payments.size}`, status: "held", currency: request.currency, amountTetri: request.amountTetri,
        confirmedTetri: 0, returnedTetri: 0, preAuth: true, merchantReference: request.paymentId, resultCode: "approved", cardMask: undefined,
      };
      payments.set(payment.providerPaymentId, payment);
      return payment;
    },
    async capture() { /* not measured */ },
    async cancel() { /* not measured */ },
    async details(id: string) { return payments.get(id); },
  };
}

async function measure(db: DatabaseSync, provider: Provider): Promise<{ p50: string; p95: string; max: string }> {
  const authority = new TestAuthority(db);
  const engine = new PaymentEngine(db, provider, authority);
  const times: number[] = [];
  for (let i = 0; i < WARM_UP + SAMPLES; i++) {
    const hold = holdCommand(`b${i}`, 9600);
    authority.allow(hold, { fundingRef: MOCK_SAVED_CARD.recId });
    const start = performance.now();
    const result = await engine.apply(hold);
    const took = performance.now() - start;
    if (result.state !== "held") throw new Error(`bench hold ended as ${result.state}`);
    if (i >= WARM_UP) times.push(took);
  }
  times.sort((a, b) => a - b);
  const at = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!.toFixed(2);
  return { p50: at(0.5), p95: at(0.95), max: times[times.length - 1]!.toFixed(2) };
}

const dir = mkdtempSync(join(tmpdir(), "qedi-bench-"));
const mock = await startMockTbc();
const rows: Record<string, unknown>[] = [];
try {
  const run = async (sqlite: string, network: string, open: () => DatabaseSync, provider: Provider) => {
    const db = open();
    try { rows.push({ sqlite, network, ...(await measure(db, provider)) }); } finally { db.close(); }
  };
  const wal = () => {
    const db = new DatabaseSync(join(dir, "wal.db"));
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
    return db;
  };
  await run("memory", "none (in-process provider)", () => new DatabaseSync(":memory:"), instantProvider());
  await run("disk, default journal, synchronous=FULL", "none (in-process provider)", () => new DatabaseSync(join(dir, "default.db")), instantProvider());
  await run("disk, WAL, synchronous=NORMAL", "none (in-process provider)", wal, instantProvider());
  await run("memory", "HTTP to the simulator on 127.0.0.1 (2 requests)", () => new DatabaseSync(":memory:"), mock.provider);
} finally {
  await mock.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(`engine.apply(hold) to verified "held": ${SAMPLES} samples after ${WARM_UP} warm-up runs, milliseconds, Node ${process.version}, ${process.platform}`);
console.table(rows);
console.log("Not included: the authorization core's own checks, the shop, TBC's real latency, any model call.");
