import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadKeys, verify, hashOf } from '@qedi/shared/node';
import { MOCK_SAVED_CARD } from '../../services/bank/src/rails/tbc-simulator.ts';
const output = new URL('./output/', import.meta.url);
const runtime = JSON.parse(readFileSync(new URL('runtime.json', output), 'utf8'));
const { urls } = runtime;
const message = 'ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.';
// Customer routes need a signed-in session (prototype sign-in): the demo button, once.
let cookie = '';
async function call(url: string, body?: unknown) {
  if (!cookie && url.startsWith(urls.bank)) cookie = (await fetch(urls.bank + '/api/session/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).headers.get('set-cookie')!.split(';')[0];
  const r = await fetch(url, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() as any };
}
assert.ok(runtime.anthropic_key_available, 'No Anthropic key: endpoint live test cannot run');
assert.deepEqual((await call(urls.tbc_mock + '/admin/stats')).data.execution, 0, 'Use a fresh simulator');
const noKey = await call(urls.agent + '/chat', { message });
assert.equal(noKey.data.error?.code, 'NO_KEY', 'Use a fresh agent');
const identity = (await call(urls.agent + '/identity')).data;
assert.equal((await call(urls.bank + '/api/cards/save', {})).status, 200);
// MOCK: customer authorization and saved card setup, reusing the existing bank e2e fixture.
// Real: the customer browser must complete setup and hand the key to the agent.
const grant = await call(urls.bank + '/api/rules', {
  rule: { customer_id: 'cus_demo', funding: { kind: 'tbc_saved_card', rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
    total_budget_tetri: 10000, per_order_max_tetri: 10000, categories: ['food'],
    shops: ['shop_a', 'shop_b'], over_limit: 'decline' },
  agent_id: identity.agent_id, agent_public_key: identity.public_key,
});
assert.equal(grant.status, 200); assert.ok(grant.data.secret);
assert.equal((await call(urls.agent + '/key', { key_id: grant.data.key_id, secret: grant.data.secret })).status, 200);
const response = await fetch(urls.agent + '/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }), signal: AbortSignal.timeout(240000) });
const text = await response.text();
const events = text.split('\n').filter(x => x.startsWith('data: ')).map(x => JSON.parse(x.slice(6)));
const payments = (await call(urls.bank + '/api/payments')).data;
const stats = (await call(urls.tbc_mock + '/admin/stats')).data;
const checks = payments.map((p: any) => {
  const r = p.receipts.at(-1);
  return { payment_id: p.id, state: p.state, amount_tetri: p.amount_tetri, cart: p.cart,
    receipt: r, signature_valid: !!r && verify(r, 'qedi/receipt/v1', loadKeys('bank').publicKey),
    receipt_matches: !!r && r.payload.payment_id === p.id && r.payload.amount_tetri === p.amount_tetri && r.payload.cart_hash === hashOf(p.cart) && r.payload.state === p.state };
});
const report = { runtime, message, prerequisite: noKey, setup: 'fixture rule/card/key through real HTTP routes', http_status: response.status, events, payments: checks, simulator: stats };
writeFileSync(new URL('agent-result.json', output), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ message, prerequisite: noKey, events, payments: checks, simulator: stats }, null, 2));
assert.equal(response.status, 200);
assert.ok(events.some(e => e.type === 'done'), 'Agent did not finish');
assert.equal(checks.length, 1);
assert.equal(checks[0].state, 'held');
assert.ok(checks[0].signature_valid && checks[0].receipt_matches);
assert.deepEqual(checks[0].cart.items.map((x: any) => [x.product_id, x.qty]), [['milk_1l', 2]]);
assert.equal(stats.execution, 1, 'Normal bank startup must reach the HTTP simulator');
assert.equal(stats.completion, 0);
