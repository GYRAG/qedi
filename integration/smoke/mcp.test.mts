import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, hashOf } from '@qedi/shared/node';
import { buildApp } from '../../services/bank/src/app.ts';
import { openDb } from '../../services/bank/src/db.ts';
import { baseRule, item, makeDeps } from '../../services/bank/src/test-helpers.ts';
import { TbcRail } from '../../services/bank/src/rails/rail.ts';
import { TbcClient } from '../../services/bank/src/rails/tbc-client.ts';
import { MOCK_CREDENTIALS, MOCK_SAVED_CARD, startMockTbc } from '../../services/bank/src/rails/tbc-simulator.ts';
import { connectBank } from '../../services/agent/src/bank-client.ts';

// MOCK: throwaway authorization, keys, and a shop-signed cart from the bank's existing test helpers.
// The bank MCP transport, SQLite, rail adapter, receipt signatures and provider HTTP are real code.
// Explicit rail injection is an adapter experiment, NOT evidence that index.ts selects this rail.
for (const outcome of ['ok', 'drop'] as const) test(`bank MCP + selected rail + HTTP simulator: ${outcome}, retry, database reopen`, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'qedi-mcp-smoke-'));
  const file = join(dir, 'qedi.db');
  const fixture = makeDeps(); fixture.deps.db.close();
  const provider = await startMockTbc();
  const rail = new TbcRail(new TbcClient({ mode: 'mock', baseUrl: provider.url, ...MOCK_CREDENTIALS, timeoutMs: 500 }));
  let db = openDb(file);
  let running = buildApp({ ...fixture.deps, db, rail });
  let url = await running.app.listen({ host: '127.0.0.1', port: 0 });
  const grant = running.bank.createRule({ rule: { ...baseRule, total_budget_tetri: 10000, per_order_max_tetri: 10000,
    funding: { kind: 'tbc_saved_card', rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } }, agent_id: 'agent_demo', agent_public_key: fixture.agentPublicKey });
  let client = await connectBank(grant.secret, url + '/mcp');
  t.after(async () => { await client.close(); await running.app.close(); db.close(); await provider.close(); });
  const cart = fixture.makeCart([item('food', 9600)]);
  const request = fixture.request(cart);
  const pay = () => client.call('request_payment', request as unknown as Record<string, unknown>);
  provider.sim.next(outcome);
  const result = await pay(); assert.ok(result.ok);
  const decision = result.data as { payment_id: string; status: string };
  assert.equal(decision.status, outcome === 'ok' ? 'approved' : 'unknown');
  const expectedState = outcome === 'ok' ? 'held' : 'unknown';
  const check = () => {
    const p = running.bank.listPayments().find(x => x.id === decision.payment_id)!;
    assert.equal(p.state, expectedState); assert.equal(p.amount_tetri, 9600);
    assert.equal(running.bank.limits(grant.key_id).remaining.total_tetri, 400);
    assert.deepEqual([provider.sim.stats.execution, provider.sim.stats.completion], [1, 0]);
    const providerPayment = provider.sim.findByMerchantPaymentId(p.id)!;
    assert.equal(providerPayment.amount, 96); assert.equal(providerPayment.status, 'WaitingConfirm');
    const receipt = p.receipts.at(-1)!;
    assert.ok(verify(receipt, 'qedi/receipt/v1', fixture.keys.bank.publicKey));
    assert.deepEqual([receipt.payload.payment_id, receipt.payload.cart_hash, receipt.payload.amount_tetri, receipt.payload.state], [p.id, hashOf(p.cart), p.amount_tetri, p.state]);
    return { payment_id: p.id, state: p.state, amount_tetri: p.amount_tetri, budget_used_or_reserved_tetri: 9600, budget_remaining_tetri: 400,
      receipt_signature_valid: true, receipt_matches: true, provider: providerPayment, simulator: { ...provider.sim.stats } };
  };
  const initial = check(); assert.deepEqual(await pay(), result); const retry = check();
  await client.close(); await running.app.close(); db.close();
  db = openDb(file); running = buildApp({ ...fixture.deps, db, rail });
  url = await running.app.listen({ host: '127.0.0.1', port: 0 });
  client = await connectBank(grant.secret, url + '/mcp');
  assert.deepEqual(await pay(), result);
  const reopened = check();
  const out = new URL('./output/', import.meta.url); mkdirSync(out, { recursive: true });
  writeFileSync(new URL(`mcp-${outcome}.json`, out), JSON.stringify({ fixture: true, rail_injection: 'explicit TbcRail; not normal startup', database: 'fresh file, closed and reopened', initial, retry, reopened }, null, 2));
  console.log(JSON.stringify({ outcome, state: reopened.state, hold: reopened.simulator.execution, capture: reopened.simulator.completion, used_or_reserved: reopened.budget_used_or_reserved_tetri, reopened: true, signature_valid: true }));
});
