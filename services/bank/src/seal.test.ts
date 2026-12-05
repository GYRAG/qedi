import assert from "node:assert/strict";
import { test } from "node:test";
import { MEMO_PATTERN } from "@qedi/seal";
import { createBank } from "./bank";
import { baseRule, item, makeDeps } from "./test-helpers";

// MOCK: a chain in memory. Real: Solana devnet (@qedi/seal/devnet).
function fakeChain() {
  const txs = new Map<string, { memo: string; finalized: boolean }>();
  return {
    txs, failNext: false,
    async write(memo: string) {
      if (this.failNext) { this.failNext = false; throw new Error("devnet unreachable"); }
      assert.match(memo, MEMO_PATTERN);
      const tx = `tx_${txs.size + 1}`;
      txs.set(tx, { memo, finalized: false });
      return tx;
    },
    async read(tx: string) { return txs.get(tx); },
  };
}

function world() {
  const k = makeDeps();
  const chain = fakeChain();
  const bank = createBank({ ...k.deps, chain });
  const { key_id } = bank.createRule({ rule: baseRule, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  const pay = () => bank.requestPayment(key_id, k.request(k.makeCart([item("food", 500)])));
  const receiptsOf = (payment_id: string) => bank.listPayments().find(p => p.id === payment_id)!.receipts.map(r => r.payload);
  return { ...k, chain, bank, pay, receiptsOf };
}

test("receipts are sealed in batches and verify against the root on chain", async () => {
  const w = world();
  const first = await w.pay();
  const [reserved, , held] = w.receiptsOf(first.payment_id);
  assert.deepEqual(await w.bank.verifyReceipt(held.id), { ok: false, merkle_root: null, solana_tx: null, seal: "pending" });

  const seal = (await w.bank.sealNow())!;
  assert.deepEqual([seal.from_seq, seal.to_seq, seal.solana_tx], [1, held.seq, "tx_1"]);
  assert.equal(w.chain.txs.get("tx_1")!.memo, `qedi-seal:v1:1-${held.seq}:${seal.merkle_root}`);
  assert.deepEqual(w.bank.recentEvents().filter(e => e.kind === "seal.written").map(e => [e.subject_id, e.data]),
    [["tx_1", { from_seq: 1, to_seq: held.seq, merkle_root: seal.merkle_root }]]);
  assert.deepEqual(await w.bank.verifyReceipt(reserved.id), { ok: true, merkle_root: seal.merkle_root, solana_tx: "tx_1", seal: "pending" });
  w.chain.txs.get("tx_1")!.finalized = true;
  assert.equal((await w.bank.verifyReceipt(held.id)).seal, "finalized");

  assert.equal(await w.bank.sealNow(), undefined);                         // nothing new, nothing written
  const second = await w.pay();
  const next = (await w.bank.sealNow())!;
  assert.deepEqual([next.from_seq, next.solana_tx], [held.seq + 1, "tx_2"]);
  assert.equal((await w.bank.verifyReceipt(w.receiptsOf(second.payment_id)[0].id)).ok, true);
  await assert.rejects(w.bank.verifyReceipt("rcpt_none"), { code: "NOT_FOUND" });
});

test("a receipt changed or removed after its seal no longer verifies", async () => {
  const w = world();
  const [, , held] = w.receiptsOf((await w.pay()).payment_id);
  await w.bank.sealNow();
  const row = w.deps.db.prepare("SELECT signed FROM receipts WHERE id = ?").get(held.id) as { signed: string };
  const edited = JSON.parse(row.signed);
  edited.payload.amount_tetri = 50;
  w.deps.db.prepare("UPDATE receipts SET signed = ? WHERE id = ?").run(JSON.stringify(edited), held.id);
  assert.equal((await w.bank.verifyReceipt(held.id)).ok, false);
  w.deps.db.prepare("UPDATE receipts SET signed = ? WHERE id = ?").run(row.signed, held.id);
  assert.equal((await w.bank.verifyReceipt(held.id)).ok, true);
  w.deps.db.prepare("DELETE FROM receipts WHERE seq = 1").run();
  assert.equal((await w.bank.verifyReceipt(held.id)).ok, false);
});

test("a failed write stores nothing and the next batch covers those receipts", async () => {
  const w = world();
  const [, , held] = w.receiptsOf((await w.pay()).payment_id);
  w.chain.failNext = true;
  await assert.rejects(w.bank.sealNow(), /devnet unreachable/);
  assert.equal((await w.bank.verifyReceipt(held.id)).seal, "pending");
  const seal = (await w.bank.sealNow())!;
  assert.equal(seal.from_seq, 1);
  assert.equal((await w.bank.verifyReceipt(held.id)).ok, true);
});
