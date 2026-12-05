// No LLM: exercise the running NORMAL bank through its MCP interface and real shop services.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadKeys, verify, hashOf, type Cart, type Signed } from '@qedi/shared/node';
import { connectBank } from '../../services/agent/src/bank-client.ts';
import { signedPaymentRequest } from '../../services/agent/src/payment.ts';
import { MOCK_SAVED_CARD } from '../../services/bank/src/rails/tbc-simulator.ts';
const output = new URL('./output/', import.meta.url);
const runtime = JSON.parse(readFileSync(new URL('runtime.json', output), 'utf8'));
const { urls } = runtime;
const drop = process.argv.includes('--drop');
async function json(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200); return await r.json() as any;
}
assert.equal((await json(urls.bank + '/api/payments')).length, 0, 'Use a fresh bank');
assert.equal((await json(urls.tbc_mock + '/admin/stats')).execution, 0, 'Use a fresh simulator');
// MOCK: fixture customer/card/key setup; never real card linking or customer consent.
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
  if (drop) await json(urls.tbc_mock + '/admin/next', { outcome: 'drop' });
  const first = await client.call('request_payment', request); assert.ok(first.ok);
  const retry = await client.call('request_payment', request); assert.deepEqual(retry, first);
  const p = (await json(urls.bank + '/api/payments')).find((p: any) => p.id === (first.data as any).payment_id);
  const stats = await json(urls.tbc_mock + '/admin/stats');
  const limits = await client.call('get_my_limits', {}); assert.ok(limits.ok);
  const receipt = p.receipts.at(-1);
  const report = { runtime, drop, payment_id: p.id, state: p.state, amount_tetri: p.amount_tetri, cart: p.cart,
    remaining: (limits.data as any).remaining, simulator: stats, same_retry: true,
    signature_valid: verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey),
    receipt_matches: receipt.payload.payment_id === p.id && receipt.payload.amount_tetri === p.amount_tetri && receipt.payload.cart_hash === hashOf(p.cart) && receipt.payload.state === p.state };
  writeFileSync(new URL('startup-result.json', output), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  assert.ok(report.signature_valid && report.receipt_matches);
  assert.equal(p.amount_tetri, 1320); assert.equal(p.state, drop ? 'unknown' : 'held');
  assert.equal((limits.data as any).remaining.total_tetri, 8680);
  assert.deepEqual([stats.execution, stats.completion], [1, 0], 'Normal startup must produce exactly one HTTP simulator hold and no capture');
} finally { await client.close(); }
