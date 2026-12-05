import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runScenario } from './scenario.mts';

test('agent replans after recorded refusal; exact captured payment is signed and proved; refund replay is single-use', async () => {
  const r = await runScenario();
  assert.deepEqual(r.first_quote!.reasons, ['OVER_PER_ORDER']);
  assert.equal(r.first_quote!.provider_holds, 0);
  assert.equal(r.first_quote!.provider_requests, 0);
  assert.notEqual(r.first_quote!.cart_id, r.second_cart_id);
  assert.equal(r.provider_holds, 1);
  assert.equal(r.provider_captures, 1);
  assert.equal(r.provider_refunds, 1);
  assert.equal(r.refunded_tetri, 9600);
  for (const key of ['payment_id', 'cart_hash', 'amount_tetri', 'state']) {
    assert.equal(r.receipt.payload[key], (r.receipt_sources as any)[key]);
  }
  assert.equal(r.signature_valid, true);
  assert.equal(r.proof_valid, true);
  assert.equal(r.tampering_rejected, true);
  const refusalAt = r.agent_tools.findIndex(t => t.received === 'OVER_TASK_BUDGET');
  assert.ok(refusalAt >= 0);
  assert.equal(r.agent_tools[refusalAt + 1].name, 'search_products');
  assert.equal(r.agent_tools[refusalAt + 2].name, 'create_cart');
});

test('lost response: agent polls status, retains reservation, sends exactly one provider hold', async () => {
  const r = await runScenario(true);
  assert.equal(r.state, 'unknown');
  assert.equal(r.provider_holds, 1);
  assert.equal(r.status_reads, 2);
  assert.deepEqual(r.trace.slice(-3).map(t => t.name), ['request_payment', 'get_payment_status', 'get_payment_status']);
});
