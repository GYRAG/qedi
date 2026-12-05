// Issues and checks the receipt for one captured payment, with the Rust receipt engine.
// Every value is read back from committed records (engine payment, core order, core receipt
// rows); every check below is computed, none is a constant.
// MOCK: the bank's receipt key is an in-memory Ed25519 key for this run, and the Merkle root is
// local. Real: Signed<Receipt> by the bank key from loadKeys("bank"), sealed on Solana devnet.
import type { KeyObject } from 'node:crypto';
import { hashOf } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';
import { signReceipt, inspectReceipt, proveReceipt, verifyInclusion } from '../../services/receipt-engine/receipt.mjs';
import type { LiveWorld } from './world.mts';

export function issueVerifiedReceipt(world: LiveWorld, payment_id: string, bankKeys: { publicKey: KeyObject; privateKey: KeyObject }) {
  const view = world.core.orderView(world.engine, payment_id);
  const payment = view.payment;
  const row = view.receipts.find(r => r.state === 'captured');
  const held = view.receipts.find(r => r.state === 'held');
  if (!payment || payment.state !== 'captured' || !row || !held) throw new Error('NO_CAPTURED_PAYMENT');
  const order = world.db.prepare('SELECT cart_json, cart_hash FROM fx_orders WHERE payment_id=?').get(payment_id)!;
  const rule = world.db.prepare('SELECT * FROM fx_rules WHERE id=?').get(world.rule_id)!;
  // The public part of the rule, without the funding reference.
  const rule_hash = hashOf({ id: rule.id, customer: rule.customer, per_order_max: rule.per_order_max,
    total_budget: rule.total_budget, over_limit: rule.over_limit, shops: JSON.parse(String(rule.shops)),
    delivery_ref: rule.delivery_ref, expires_at: rule.expires_at });
  const payload = { id: row.id, seq: row.seq, payment_id: payment.payment_id, cart_hash: String(order.cart_hash),
    rule_hash, amount_tetri: payment.captured_tetri, state: payment.state, at: row.at };

  const envelope = signReceipt(payload, bankKeys.privateKey);
  world.db.exec('CREATE TABLE IF NOT EXISTS live_signed_receipts (id TEXT PRIMARY KEY, envelope TEXT NOT NULL)');
  world.db.prepare('INSERT INTO live_signed_receipts VALUES (?,?)').run(payload.id, JSON.stringify(envelope));
  // Everything below checks the stored copy, not the object just built.
  const stored = JSON.parse(String(world.db.prepare('SELECT envelope FROM live_signed_receipts WHERE id=?').get(payload.id)!.envelope));
  const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

  let fingerprint: string | null = null;
  const signature_valid = !throws(() => { fingerprint = inspectReceipt(stored, bankKeys.publicKey).fingerprint; });
  const provider = world.simulator().record(payment_id);
  const matches = {
    payment_id: stored.payload.payment_id === payment_id && payment.payment_id === payment_id,
    cart_hash: stored.payload.cart_hash === payment.cart_hash
      && stored.payload.cart_hash === hashOf(JSON.parse(String(order.cart_json))),
    amount: stored.payload.amount_tetri === payment.captured_tetri && stored.payload.amount_tetri === row.amount_tetri
      && Math.round(Number(provider?.confirmedAmount) * 100) === payment.captured_tetri,
    state: stored.payload.state === 'captured' && row.state === 'captured' && provider?.status === 'Succeeded',
  };
  const heldEnvelope = signReceipt({ ...payload, id: held.id, seq: held.seq, amount_tetri: held.amount_tetri, state: held.state, at: held.at }, bankKeys.privateKey);
  const proof = proveReceipt([heldEnvelope, stored], 1, bankKeys.publicKey);
  const inclusion_valid = verifyInclusion(stored, proof.steps, proof.root, bankKeys.publicKey) === true;
  const other_leaf_rejected = verifyInclusion(heldEnvelope, proof.steps, proof.root, bankKeys.publicKey) === false;
  const tamper_rejected = throws(() => inspectReceipt({ ...stored, payload: { ...stored.payload, amount_tetri: stored.payload.amount_tetri + 800 } }, bankKeys.publicKey));
  const matches_stored_payment = Object.values(matches).every(Boolean);
  return {
    verified: signature_valid && matches_stored_payment && inclusion_valid && other_leaf_rejected && tamper_rejected,
    receipt_id: String(stored.payload.id), seq: Number(stored.payload.seq), payment_id: String(stored.payload.payment_id),
    cart_hash: String(stored.payload.cart_hash), amount_tetri: Number(stored.payload.amount_tetri), state: String(stored.payload.state),
    checks: { signature_valid, matches_stored_payment, matches, inclusion_valid, other_leaf_rejected, tamper_rejected },
    fingerprint, merkle_root: String(proof.root), seal: 'local Merkle root only; not sealed on Solana',
    envelope: stored,
  };
}
