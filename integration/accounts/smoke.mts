// Offline smoke through the normal startup, web proxy, agent HTTP, bank MCP and account HTTP simulator.
// No API credits or credentials. A fresh database/port set is mandatory on every run.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { URLS, loadKeys, verify, hashOf } from '@qedi/shared/node';
import type { PaymentState, Signed, Receipt, Cart } from '@qedi/shared';
process.env.AGENT_MODE = 'fixture'; process.env.ACCOUNT_PAYMENT_MODE = 'simulator'; process.env.QEDI_ACCOUNT_CATALOG = '1';
process.argv.push('--isolated');
await import('../../scripts/dev.mts');
const base = URLS.web; // Same Vite proxies the customer browser uses; not direct adapter injection.
let cookie = ''; let csrf = '';
async function request(path: string, body?: unknown) {
  const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', cookie, 'x-qedi-csrf': csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return r;
}
async function json(path: string, body?: unknown): Promise<any> { const r = await request(path, body); assert.equal(r.status, 200, `HTTP ${r.status}: ${path}`); return r.json(); }
type Payment = { id: string; state: PaymentState; amount_tetri: number; cart: Cart; receipts: Signed<Receipt>[]; reasons: string[] };
try {
  const session = await request('/api/customer/session'); cookie = session.headers.get('set-cookie')!.split(';')[0]; csrf = (await session.json()).csrf;
  const config = await json('/api/config'); assert.equal(config.payment_mode, 'account-simulator'); assert.equal(config.agent_mode, 'fixture');
  await json('/api/account/connect', {}); assert.equal((await json('/api/rules')).length, 0, 'linking alone cannot grant authority');
  const absent = process.argv.includes('--no-alternative'); const drop = process.argv.includes('--drop'); const confirm = process.argv.includes('--confirm');
  const grant = await json('/api/account/permissions', { total_budget_tetri: 10000, per_order_max_tetri: 10000, categories: ['food'], shops: absent ? ['shop_a'] : ['shop_a', 'shop_b'], expires_at: new Date(Date.now() + 86400000).toISOString(), confirmed: true });
  await json('/agent/key', grant);
  if (drop || confirm) await json('/api/account/simulator/next', { outcome: drop ? 'drop' : 'confirm' });
  const task = { request_id: randomUUID(), message: 'კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.' };
  const response = await request('/agent/chat', task); assert.equal(response.status, 200);
  const text = await response.text(); const events = text.split('\n').filter(x => x.startsWith('data: ')).map(x => JSON.parse(x.slice(6)));
  assert.ok(!events.some(e => e.type === 'error'), JSON.stringify(events));
  const decisions = events.filter(e => e.type === 'decision').map(e => e.data);
  assert.equal(decisions[0].status, 'declined'); assert.ok(decisions[0].reasons.includes('OVER_PER_ORDER'));
  let payments = await json('/api/payments') as Payment[];
  const declined = payments.find(p => p.id === decisions[0].payment_id)!; assert.equal(declined.amount_tetri, 10400); assert.equal(declined.cart.fees_tetri, 800);
  let stats = await json('/api/account/stats'); let account = await json('/api/account');
  let valid: boolean | null = null;
  if (absent) {
    assert.equal(stats.dispatches, 0); assert.equal(stats.debits, 0); assert.equal(account.balance_tetri, 50000);
    assert.equal(decisions.length, 1); assert.match(events.at(-1).text, /104.*100/); assert.match(events.at(-1).text, /ალტერნატივა ვერ მოიძებნა/);
  } else {
    const id = decisions[1].payment_id;
    assert.equal(decisions[1].status, drop ? 'unknown' : confirm ? 'awaiting_bank_confirmation' : 'approved');
    let payment = payments.find(p => p.id === id)!;
    assert.notEqual(payment.cart.id, declined.cart.id); assert.equal(payment.amount_tetri, 9600); assert.equal(payment.cart.fees_tetri, 0);
    assert.deepEqual(payment.cart.items, declined.cart.items);
    assert.equal(stats.dispatches, 1); assert.equal(stats.debits, confirm ? 0 : 1);
    if (confirm) {
      assert.equal(payment.state, 'awaiting_bank_confirmation'); assert.equal(account.balance_tetri, 50000);
      await json('/api/payments/' + id + '/bank-confirmation', {});
      payments = await json('/api/payments'); payment = payments.find(p => p.id === id)!;
    }
    assert.equal(payment.state, 'settled');
    const receipt = payment.receipts.at(-1)!;
    valid = verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey); assert.ok(valid);
    assert.deepEqual([receipt.payload.payment_id, receipt.payload.cart_hash, receipt.payload.amount_tetri, receipt.payload.state], [id, hashOf(payment.cart), 9600, 'settled']);
    const altered = structuredClone(receipt); altered.payload.amount_tetri = 10400; assert.equal(verify(altered, 'qedi/receipt/v1', loadKeys('bank').publicKey), false);
    assert.equal((await json('/api/receipts/' + receipt.payload.id + '/verify')).ok, true);
  }
  const repeat = await request('/agent/chat', task); assert.equal(await repeat.text(), text);
  stats = await json('/api/account/stats'); account = await json('/api/account');
  assert.equal(stats.dispatches, absent ? 0 : 1); assert.equal(stats.debits, absent ? 0 : 1); assert.equal(account.balance_tetri, absent ? 50000 : 40400);
  await json('/api/keys/' + grant.key_id + '/revoke', {});
  const revoked = await request('/agent/chat', { ...task, request_id: randomUUID() }); const revokedEvents = await revoked.text();
  assert.ok(revokedEvents.includes('KEY_REVOKED')); assert.equal((await json('/api/account/stats')).dispatches, stats.dispatches);
  const evidence = { scenario: absent ? 'no-eligible-alternative' : drop ? 'lost-response' : confirm ? 'bank-confirmation' : '104-to-96', mode: config, model: 'scripted fixture; no Anthropic', events, payments, simulator: stats, account, receipt_signature_valid: valid, repeated_task_no_new_dispatch: true, revoked_task_no_new_dispatch: true };
  const output = join(process.env.QEDI_DATA_DIR!, 'account-smoke.json'); writeFileSync(output, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ PASS: evidence.scenario, bank_payment_requests: decisions.length, provider_requests: stats.dispatches, debits: stats.debits, balance_tetri: account.balance_tetri, receipt_signature_valid: valid, output }, null, 2));
  process.exit(0);
} catch (error) { console.error(error instanceof Error ? error.message : 'Account smoke failed'); process.exit(1); }
