import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashOf, verify } from '@qedi/shared/node';
import { buildApp } from '../app';
import { openDb } from '../db';
import { item, makeDeps } from '../test-helpers';
import { connectBank } from '../../../agent/src/bank-client';
import { AccountRail } from './rail';
import { accountSimulator } from './simulator';

async function world(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'qedi-account-'));
  const sim = accountSimulator(join(dir, 'provider.db'));
  const url = await sim.listen({ host: '127.0.0.1', port: 0 });
  const rail = new AccountRail(url); const f = makeDeps(); f.deps.db.close();
  let db = openDb(join(dir, 'bank.db'));
  let app = buildApp({ ...f.deps, db, rail }, { rail, identity: { agent_id: 'agent_demo', public_key: f.agentPublicKey } });
  let bankUrl = await app.app.listen({ host: '127.0.0.1', port: 0 });
  const session = await app.app.inject('/api/customer/session'); const cookie = String(session.headers['set-cookie']).split(';')[0];
  const headers = { 'content-type': 'application/json', cookie, 'x-qedi-csrf': session.json().csrf };
  const post = (path: string, payload: unknown = {}) => app.app.inject({ method: 'POST', url: path, headers, payload: JSON.stringify(payload) });
  let client: Awaited<ReturnType<typeof connectBank>> | undefined;
  t.after(async () => { await client?.close(); await app.app.close(); db.close(); await sim.close(); });
  return { f, rail, post, headers, get app() { return app; },
    async grant() {
      assert.equal((await post('/api/account/connect')).statusCode, 200);
      const r = await post('/api/account/permissions', { total_budget_tetri: 10000, per_order_max_tetri: 10000,
        categories: ['food'], shops: ['shop_a', 'shop_b'], expires_at: new Date(Date.now() + 86400000).toISOString(), confirmed: true });
      assert.equal(r.statusCode, 200, r.body); const g = r.json(); client = await connectBank(g.secret, bankUrl + '/mcp'); return g;
    },
    async pay(request: unknown) { return client!.call('request_payment', request as Record<string, unknown>); },
    stats: () => rail.call<{ dispatches: number; debits: number }>('/sim/stats'),
    async reopen(secret: string) {
      await client?.close(); await app.app.close(); db.close(); db = openDb(join(dir, 'bank.db'));
      app = buildApp({ ...f.deps, db, rail }, { rail, identity: { agent_id: 'agent_demo', public_key: f.agentPublicKey } });
      bankUrl = await app.app.listen({ host: '127.0.0.1', port: 0 }); client = await connectBank(secret, bankUrl + '/mcp');
    },
  };
}

test('account link is not permission; only customer grants; 104 declined with zero dispatch, 96 settled once with exact receipt, revoke blocks', async t => {
  const w = await world(t);
  assert.equal((await w.app.app.inject({ method: 'POST', url: '/api/account/connect', payload: {} })).statusCode, 403);
  assert.equal((await w.post('/api/account/connect')).statusCode, 200);
  assert.equal(w.app.bank.listRules().length, 0);
  const g = await w.grant();
  assert.equal((await w.app.app.inject({ method: 'POST', url: '/api/account/permissions', headers: { ...w.headers, authorization: 'Bearer ' + g.secret }, payload: {} })).statusCode, 403);
  const first = w.f.makeCart([item('food', 9600)], { fees_tetri: 800, total_tetri: 10400 });
  const decline = await w.pay(w.f.request(first)); assert.ok(decline.ok);
  assert.equal((decline.data as any).status, 'declined'); assert.ok((decline.data as any).reasons.includes('OVER_PER_ORDER'));
  assert.equal((await w.stats()).dispatches, 0); assert.equal((await w.rail.account()).balance_tetri, 50000);
  const cart = w.f.makeCart([item('food', 9600)]); assert.notEqual(cart.payload.id, first.payload.id);
  const request = w.f.request(cart); const result = await w.pay(request); assert.ok(result.ok);
  assert.equal((result.data as any).status, 'approved'); assert.deepEqual(await w.pay(request), result);
  const p = w.app.bank.listPayments().find(p => p.id === (result.data as any).payment_id)!;
  assert.equal(p.state, 'settled'); assert.equal(p.amount_tetri, 9600); assert.equal(p.tbc_pay_id, null);
  assert.ok(p.provider_payment_id); assert.equal((await w.rail.account()).balance_tetri, 40400);
  assert.equal((await w.stats()).dispatches, 1); assert.equal((await w.stats()).debits, 1);
  const receipt = p.receipts.at(-1)!; assert.ok(verify(receipt, 'qedi/receipt/v1', w.f.keys.bank.publicKey));
  assert.deepEqual([receipt.payload.payment_id, receipt.payload.cart_hash, receipt.payload.amount_tetri, receipt.payload.state], [p.id, hashOf(cart.payload), 9600, 'settled']);
  const swapped = w.f.request(w.f.makeCart([item('food', 100)])); swapped.payload.cart.payload.items[0].name = 'forged';
  assert.ok((await w.pay(swapped) as any).data.reasons.includes('BAD_AGENT_SIGNATURE'));
  await w.post('/api/keys/' + g.key_id + '/revoke');
  assert.ok((await w.pay(w.f.request(w.f.makeCart([item('food', 100)]))) as any).data.reasons.includes('KEY_REVOKED'));
  assert.equal((await w.stats()).dispatches, 1);
  assert.ok(!JSON.stringify([cart, p, w.app.bank.limits(g.key_id)]).includes('rec_id'));
});

test('lost account response: unknown reserves 9600, retry/reopen never dispatch; verified status alone settles', async t => {
  const w = await world(t); const g = await w.grant();
  await w.rail.call('/sim/next', { outcome: 'drop' });
  const request = w.f.request(w.f.makeCart([item('food', 9600)]));
  const r = await w.pay(request); assert.ok(r.ok); const id = (r.data as any).payment_id;
  assert.equal((r.data as any).status, 'unknown'); assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 400);
  assert.deepEqual(await w.pay(request), r); await w.reopen(g.secret); assert.deepEqual(await w.pay(request), r);
  assert.equal(w.app.bank.listPayments()[0].state, 'unknown'); assert.equal((await w.stats()).dispatches, 1); assert.equal((await w.stats()).debits, 1);
  assert.throws(() => w.app.bank.reconcile(id, { outcome: 'declined' }), /verified provider status/);
  assert.equal((await w.app.bank.refreshPaymentStatus(g.key_id, id)).state, 'settled');
  assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 400); assert.equal((await w.stats()).dispatches, 1);
});

test('Qedi permission does not confirm a bank payment; await confirmation with reservation, settle once on explicit simulator confirmation', async t => {
  const w = await world(t); const g = await w.grant(); await w.rail.call('/sim/next', { outcome: 'confirm' });
  const r = await w.pay(w.f.request(w.f.makeCart([item('food', 9600)]))); assert.ok(r.ok); const id = (r.data as any).payment_id;
  assert.equal((r.data as any).status, 'awaiting_bank_confirmation'); assert.equal((await w.stats()).debits, 0);
  assert.equal((await w.rail.account()).balance_tetri, 50000); assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 400);
  assert.equal((await w.app.bank.refreshPaymentStatus(g.key_id, id)).state, 'awaiting_bank_confirmation');
  const confirmed = await w.post('/api/payments/' + id + '/bank-confirmation'); assert.equal(confirmed.json().state, 'settled');
  await w.rail.call('/sim/payments/' + id + '/confirm', {}); assert.equal((await w.stats()).debits, 1);
});


test('concurrent account submissions and budget race dispatch only once', async t => {
  const w = await world(t); const g = await w.grant();
  const results = await Promise.all([7000, 7000].map(amount => w.pay(w.f.request(w.f.makeCart([item('food', amount)])))));
  assert.deepEqual(results.map(r => (r as any).data.status).sort(), ['approved', 'declined']);
  assert.equal((await w.stats()).dispatches, 1); assert.equal((await w.stats()).debits, 1);
  assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 3000);
  const reserved = w.app.bank.reserve(g.key_id, w.f.request(w.f.makeCart([item('food', 100)])));
  await Promise.all([w.app.bank.submit(reserved.payment.id), w.app.bank.submit(reserved.payment.id)]);
  assert.equal((await w.stats()).dispatches, 2); assert.equal((await w.stats()).debits, 2);
});

test('foreign or mismatched account evidence cannot release or settle an unknown reservation', async t => {
  const w = await world(t); const g = await w.grant(); await w.rail.call('/sim/next', { outcome: 'drop' });
  const r = await w.pay(w.f.request(w.f.makeCart([item('food', 9600)]))); const id = (r as any).data.payment_id;
  const inspect = w.rail.inspectAccount.bind(w.rail);
  for (const mismatch of [{ payment_id: 'pay_foreign' }, { amount_tetri: 10400 }, { account_id: 'account_foreign' }, { shop_id: 'shop_c' }, { cart_hash: '0'.repeat(64) }, { currency: 'USD' }, { state: 'processing' }]) {
    w.rail.inspectAccount = async input => ({ ...await inspect(input), ...mismatch }) as any;
    assert.equal((await w.app.bank.refreshPaymentStatus(g.key_id, id)).state, 'unknown');
    assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 400);
  }
  w.rail.inspectAccount = inspect;
  assert.equal((await w.app.bank.refreshPaymentStatus(g.key_id, id)).state, 'settled');
  assert.equal((await w.stats()).dispatches, 1); assert.equal((await w.stats()).debits, 1);
});

test('exact cart, delivery, shops, expiry and integer tetri are enforced on the account path', async t => {
  const w = await world(t); const g = await w.grant();
  const changed = w.f.makeCart([item('food', 100)]); changed.payload.items[0].product_id = 'different_same_price';
  assert.ok((await w.pay(w.f.request(changed)) as any).data.reasons.includes('BAD_CART_SIGNATURE'));
  assert.ok((await w.pay(w.f.request(w.f.makeCart([item('food', 100)], { delivery_ref: 'foreign_address' }))) as any).data.reasons.includes('DELIVERY_MISMATCH'));
  assert.ok((await w.pay(w.f.request(w.f.makeCart([item('food', 100)], { shop_id: 'shop_c' }))) as any).data.reasons.includes('SHOP_NOT_ALLOWED'));
  assert.ok((await w.pay(w.f.request(w.f.makeCart([item('electronics', 100)]))) as any).data.reasons.includes('CATEGORY_NOT_ALLOWED'));
  const expiration = w.app.bank.listRules()[0].rule.expires_at; w.f.setNow(new Date(Date.parse(expiration) + 1000));
  assert.ok((await w.pay(w.f.request(w.f.makeCart([item('food', 100)]))) as any).data.reasons.includes('KEY_EXPIRED'));
  await assert.rejects(w.rail.call('/sim/payments', { payment_id: 'pay_fraction', account_id: 'account_demo', amount_tetri: 123.1, currency: 'GEL', shop_id: 'shop_a', cart_hash: '0'.repeat(64) }));
  assert.equal((await w.stats()).dispatches, 0); assert.equal((await w.stats()).debits, 0);
  assert.equal(w.app.bank.limits(g.key_id).remaining.total_tetri, 10000);
});
