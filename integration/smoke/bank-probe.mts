// No LLM: exercise the running NORMAL bank through its MCP interface and real shop services.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadKeys, verify, hashOf, type Cart, type Signed } from '@qedi/shared/node';
import { connectBank } from '../../services/agent/src/bank-client.ts';
import { signedPaymentRequest } from '../../services/agent/src/payment.ts';
import { MOCK_SAVED_CARD } from '../../services/bank/src/rails/tbc-simulator.ts';
const output = new URL('./output/', import.meta.url);
const runtime = JSON.parse(readFileSync(new URL('runtime.json', output), 'utf8'));
const { urls } = runtime;
const drop = process.argv.includes('--drop');
const noCallback = process.argv.includes('--drop-no-callback');
const reconcileHeld = process.argv.includes('--reconcile-held');
assert.ok(!(drop && noCallback), 'Choose --drop or --drop-no-callback');
assert.ok(!reconcileHeld || noCallback, '--reconcile-held requires --drop-no-callback');
// Customer routes need a signed-in session (prototype sign-in): the demo button, once.
let cookie = '';
async function json(url: string, body?: unknown) {
  if (!cookie && url.startsWith(urls.bank)) cookie = (await fetch(urls.bank + '/api/session/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).headers.get('set-cookie')!.split(';')[0];
  const r = await fetch(url, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  assert.equal(r.status, 200); return await r.json() as any;
}
assert.equal((await json(urls.bank + '/api/payments')).length, 0, 'Use a fresh bank');
assert.equal((await json(urls.tbc_mock + '/admin/stats')).execution, 0, 'Use a fresh simulator');
// MOCK: fixture customer/card/key setup; never real card linking or customer consent.
await json(urls.bank + '/api/cards/save', {});
const agent = loadKeys('agent_demo');
const grant = await json(urls.bank + '/api/rules', { rule: { customer_id: 'cus_demo',
  funding: { kind: 'tbc_saved_card', rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
  total_budget_tetri: 10000, per_order_max_tetri: 10000, categories: ['food'], shops: ['shop_b'], over_limit: 'decline' },
  agent_id: 'agent_demo', agent_public_key: agent.publicKeyB64u });
const client = await connectBank(grant.secret, urls.bank + '/mcp');
try {
  const cartResult = await client.call('create_cart', { shop_id: 'shop_b', items: [{ product_id: 'milk_1l', qty: 2 }] });
  assert.ok(cartResult.ok); const cart = cartResult.data as Signed<Cart>;
  const request = signedPaymentRequest(cart, agent.privateKey) as unknown as Record<string, unknown>;
  if (drop || noCallback) await json(urls.tbc_mock + '/admin/next', { outcome: noCallback ? 'drop_no_callback' : 'drop' });
  const first = await client.call('request_payment', request); assert.ok(first.ok);
  const paymentId = (first.data as any).payment_id;
  const retry = await client.call('request_payment', request); assert.ok(retry.ok);
  assert.equal((retry.data as any).payment_id, paymentId);
  const read = async () => (await json(urls.bank + '/api/payments')).find((p: any) => p.id === paymentId);
  let p = await read();
  // The callback is asynchronous. Inspect the latest state, not the earlier Decision.
  if (drop) {
    const until = Date.now() + 5000;
    while (p.state !== 'held' && Date.now() < until) { await delay(25); p = await read(); }
    assert.ok(p.receipts.some((r: any) => r.payload.state === 'unknown'), 'Lost response must be recorded before callback recovery');
  }
  if (noCallback) { await delay(250); p = await read(); }
  const replay = await client.call('request_payment', request); assert.ok(replay.ok);
  assert.equal((replay.data as any).payment_id, paymentId);
  assert.equal((replay.data as any).status, noCallback ? 'unknown' : 'approved');
  const stats = await json(urls.tbc_mock + '/admin/stats');
  const limits = await client.call('get_my_limits', {}); assert.ok(limits.ok);
  const receipt = p.receipts.at(-1);
  const report = { runtime, scenario: noCallback ? 'drop_no_callback' : drop ? 'drop' : 'ok', payment_id: p.id, state: p.state, amount_tetri: p.amount_tetri, cart: p.cart,
    initial_decision: first.data, retry_decision: retry.data, latest_replay: replay.data,
    receipt_states: p.receipts.map((r: any) => r.payload.state),
    remaining: (limits.data as any).remaining, simulator: stats, same_payment: true,
    signature_valid: verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey),
    receipt_matches: receipt.payload.payment_id === p.id && receipt.payload.amount_tetri === p.amount_tetri && receipt.payload.cart_hash === hashOf(p.cart) && receipt.payload.state === p.state };
  writeFileSync(new URL('startup-result.json', output), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  assert.ok(report.signature_valid && report.receipt_matches);
  assert.equal(p.amount_tetri, 1320); assert.equal(p.state, noCallback ? 'unknown' : 'held');
  assert.equal((limits.data as any).remaining.total_tetri, 8680);
  assert.deepEqual([stats.execution, stats.completion], [1, 0], 'Normal startup must produce exactly one HTTP simulator hold and no capture');
  if (noCallback) assert.equal(stats.callbacks, 0);
  if (drop) assert.ok(stats.callbacks >= 1 && stats.details >= 1, 'Callback must trigger an independent provider-details check');
  if (reconcileHeld) {
    // MOCK: an analyst gets the exact provider reference from the simulator. TBC has no such lookup.
    const providerRecord = await json(urls.tbc_mock + '/admin/payments?merchantPaymentId=' + encodeURIComponent(paymentId));
    const reconciled = await json(urls.bank + '/api/payments/' + paymentId + '/reconcile', { outcome: 'held', tbc_pay_id: providerRecord.payId });
    assert.equal(reconciled.state, 'held');
    const after = await read();
    const afterStats = await json(urls.tbc_mock + '/admin/stats');
    const afterReceipt = after.receipts.at(-1);
    assert.ok(verify(afterReceipt, 'qedi/receipt/v1', loadKeys('bank').publicKey));
    assert.equal(afterReceipt.payload.cart_hash, hashOf(after.cart));
    assert.equal(afterReceipt.payload.payment_id, paymentId);
    assert.equal(afterReceipt.payload.amount_tetri, 1320);
    assert.equal(afterReceipt.payload.state, 'held');
    assert.deepEqual([afterStats.execution, afterStats.completion, afterStats.callbacks], [1, 0, 0]);
    const afterLimits = await client.call('get_my_limits', {}); assert.ok(afterLimits.ok);
    assert.equal((afterLimits.data as any).remaining.total_tetri, 8680);
    const evidence = { before: report, after: { payment_id: paymentId, state: after.state, simulator: afterStats,
      remaining_tetri: 8680, signature_valid: true, receipt_matches: true }, provider_reference_source: 'simulator-only lookup; not a TBC API' };
    writeFileSync(new URL('reconcile-result.json', output), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence.after, null, 2));
  }
} finally { await client.close(); }
