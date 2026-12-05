// No LLM: direct account payment through the running NORMAL bank (started by serve.mts from
// services/bank/src/index.ts), its MCP interface and the real shop services.
// The customer has a linked test account and no card. Run it against a fresh `serve.mts`:
//   npx tsx integration/smoke/account-probe.mts          one approved payment
//   npx tsx integration/smoke/account-probe.mts --drop   the account simulator's answer is lost
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadKeys, verify, hashOf, type Cart, type Decision, type Signed } from '@qedi/shared/node';
import { connectBank } from '../../services/agent/src/bank-client.ts';
import { signedPaymentRequest } from '../../services/agent/src/payment.ts';
import { MOCK_TEST_ACCOUNT } from '../../services/bank/src/rails/account-simulator.ts';
const output = new URL('./output/', import.meta.url);
const runtime = JSON.parse(readFileSync(new URL('runtime.json', output), 'utf8'));
const { urls } = runtime;
const drop = process.argv.includes('--drop');
async function json(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(r.status, 200, url); return await r.json() as any;
}
const accountSim = async () => ({ stats: await json(urls.tbc_mock + '/admin/account/stats'), requests: await json(urls.tbc_mock + '/admin/account/requests') as { method: string; path: string; body: Record<string, unknown> }[] });
assert.equal((await json(urls.bank + '/api/payments')).length, 0, 'Use a fresh bank');
assert.equal((await json(urls.bank + '/api/rules')).length, 0, 'Use a fresh bank');
assert.equal((await accountSim()).requests.length, 0, 'Use a fresh simulator');
// MOCK: fixture customer, linked test account and key setup through the bank's real HTTP route; never real
// account linking or customer consent. The rule carries an account and no card: there is no rec_id anywhere.
const agent = loadKeys('agent_demo');
const grant = await json(urls.bank + '/api/rules', { rule: { customer_id: 'cus_demo',
  funding: { kind: 'tbc_account', account_id: MOCK_TEST_ACCOUNT.accountId, masked: MOCK_TEST_ACCOUNT.masked },
  total_budget_tetri: 10000, per_order_max_tetri: 2000, categories: ['food'], shops: ['shop_b'], over_limit: 'decline' },
  agent_id: 'agent_demo', agent_public_key: agent.publicKeyB64u });
const stored = (await json(urls.bank + '/api/rules'))[0];
assert.equal(stored.rule.funding.kind, 'tbc_account');
assert.ok(!('rec_id' in stored.rule.funding) && !JSON.stringify(stored).includes(MOCK_TEST_ACCOUNT.accountId), 'no card on the rule, account id masked');
const client = await connectBank(grant.secret, urls.bank + '/mcp');
try {
  const cart = async (qty: number) => {
    const r = await client.call('create_cart', { shop_id: 'shop_b', items: [{ product_id: 'milk_1l', qty }] });
    assert.ok(r.ok); return r.data as Signed<Cart>;
  };
  const pay = async (request: unknown) => {
    const r = await client.call('request_payment', request as Record<string, unknown>);
    assert.ok(r.ok); return r.data as Decision;
  };
  // The bank's own checks come first and send nothing: the spending limit, then the agent's Ed25519 signature.
  const overLimit = await pay(signedPaymentRequest(await cart(5), agent.privateKey));           // 5 x 410 + 500 = 2,550 > 2,000
  assert.deepEqual([overLimit.status, overLimit.reasons], ['declined', ['OVER_PER_ORDER']]);
  const forged = await pay(signedPaymentRequest(await cart(1), generateKeyPairSync('ed25519').privateKey));
  assert.deepEqual([forged.status, forged.reasons], ['declined', ['BAD_AGENT_SIGNATURE']]);
  assert.equal((await accountSim()).requests.length, 0, 'A refused request must not reach the account simulator');

  const request = signedPaymentRequest(await cart(2), agent.privateKey);                         // 2 x 410 + 500 = 1,320
  if (drop) await json(urls.tbc_mock + '/admin/account/next', { outcome: 'drop' });
  const first = await pay(request);
  assert.deepEqual(await pay(request), first, 'The identical request must return the same decision');
  const p = (await json(urls.bank + '/api/payments')).find((p: any) => p.id === first.payment_id);
  const account = await accountSim();
  const checkout = await json(urls.tbc_mock + '/admin/stats');
  const limits = await client.call('get_my_limits', {}); assert.ok(limits.ok);
  const receipt = p.receipts.at(-1);
  const report = { runtime, drop, funding: stored.rule.funding,
    refused_before_the_rail: { over_limit: overLimit.reasons, forged_signature: forged.reasons },
    payment_id: p.id, decision: first.status, state: p.state, amount_tetri: p.amount_tetri, provider_id: p.tbc_pay_id,
    remaining: (limits.data as any).remaining, same_retry: true,
    signature_valid: verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey),
    receipt_matches: receipt.payload.payment_id === p.id && receipt.payload.amount_tetri === p.amount_tetri && receipt.payload.cart_hash === hashOf(p.cart) && receipt.payload.state === p.state,
    account_simulator: account, checkout_simulator: checkout };
  writeFileSync(new URL(drop ? 'account-drop.json' : 'account-result.json', output), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  assert.ok(report.signature_valid && report.receipt_matches);
  assert.equal(p.amount_tetri, 1320); assert.equal(p.state, drop ? 'unknown' : 'held');
  assert.equal((limits.data as any).remaining.total_tetri, 8680);
  // Exactly one payment request reached the account simulator, and it carries no card id and no recId.
  assert.deepEqual([account.stats.hold, account.stats.capture, account.stats.release], [1, 0, 0], 'Normal startup must produce exactly one account hold');
  assert.equal(account.requests.length, 1);
  assert.deepEqual([account.requests[0].method, account.requests[0].path], ['POST', '/account-sim/v1/holds']);
  assert.deepEqual(Object.keys(account.requests[0].body).sort(), ['accountId', 'amountTetri', 'currency', 'merchantPaymentId']);
  assert.doesNotMatch(JSON.stringify(account.requests), /rec_?id|card|pan\b/i);
  // The card simulator, the only place a recId could go, was not called at all.
  assert.deepEqual([checkout.token, checkout.execution, checkout.completion], [0, 0, 0], 'An account payment must not touch Checkout');
} finally { await client.close(); }
