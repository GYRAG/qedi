// Offline tests of live mode. The model is a MOCK script (mock-model.mts), never Claude; everything
// else is the code live mode runs: LiveShoppingAgent -> MCP over loopback HTTP -> bank fixture core
// -> PaymentEngine -> TbcClient -> local simulator -> Rust receipt engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectSimulator } from '../../services/agent/src/adapters.mts';
import type { Model } from '../../services/agent/src/agent.mts';
import type { LiveLimits } from '../../services/agent/src/live-agent.mts';
import { MOCK_SAVED_CARD } from '../../services/bank/src/rails/mock-tbc.mts';
import { sign } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';
import { startBankMcp } from './bank-mcp.mts';
import { MOCK_MODEL_ID, mockModel, reactiveShopper } from './mock-model.mts';
import { eventLine, summaryLines } from './report.mts';
import type { MockPolicy } from './mock-model.mts';
import { runLiveTask } from './session.mts';
import { createLiveWorld } from './world.mts';

const TASK = 'მიყიდე 5 კგ ბრინჯი, 1 ლ ზეითუნის ზეთი და ორი 500 გ ყავა, სახლში მიწოდებით. უმჯობესია დღესვე მომიტანონ, მაგრამ თუ არ გამოვა, ხვალაც მაწყობს.';
const BASKET = [{ product_id: 'rice-5kg', qty: 1 }, { product_id: 'olive-oil-1l', qty: 1 }, { product_id: 'coffee-500g', qty: 2 }];

async function run(options: { policy?: MockPolicy; wrap?: (model: Model) => Model; alternative?: boolean; over_limit?: 'ask' | 'decline';
  provider_next?: 'ok' | 'drop' | 'decline'; limits?: Partial<LiveLimits> } = {}) {
  const m = mockModel(options.policy ?? reactiveShopper());
  const result = await runLiveTask({ message: TASK, model: options.wrap ? options.wrap(m.model) : m.model,
    model_label: { live: false, requested: MOCK_MODEL_ID }, alternative: options.alternative, over_limit: options.over_limit,
    provider_next: options.provider_next, limits: options.limits });
  return { r: result.response, m, result };
}
const afterPayment = (r: { bank_calls: { tool: string }[] }) =>
  r.bank_calls.slice(r.bank_calls.map(c => c.tool).lastIndexOf('request_payment') + 1).map(c => c.tool);

// MOCK: a model that ignores the bank's answer and keeps trying to shop and pay.
function pushy(): MockPolicy {
  const base = reactiveShopper();
  let cartId = '', after = 0;
  return (seen, turn) => {
    const last = seen?.at(-1)?.value;
    if (last?.cart_id) cartId = last.cart_id;
    if (!after && last?.status !== 'pending_approval' && last?.status !== 'unknown') return base(seen, turn);
    after++;
    if (after === 1) return { calls: [{ name: 'search_products', input: { query: 'ბრინჯი' } },
      { name: 'create_cart', input: { shop_id: 'shop_b', items: BASKET } }] };
    if (after === 2) return { calls: [{ name: 'request_payment', input: { cart_id: cartId } }, { name: 'get_payment_status', input: {} }] };
    return { text: 'მეტს ვერაფერს ვაკეთებ.' };
  };
}

test('bank refuses 96 + 8; the model gets that answer and buys a new offer: one hold, captured, verified receipt', async () => {
  const { r, m, result } = await run();
  // The first offer was refused by the bank's own rule before anything reached the simulator.
  assert.equal(r.environment.bank_per_order_limit_tetri, 10_000);
  assert.equal(r.declined.length, 1);
  const refused = r.declined[0];
  assert.deepEqual([refused.shop_id, refused.goods_tetri, refused.delivery_fee_tetri, refused.total_tetri, refused.reasons],
    ['shop_a', 9600, 800, 10_400, ['OVER_PER_ORDER']]);
  assert.deepEqual([refused.sent_to_provider, refused.simulator_hold_requests_when_decided], [false, 0]);
  // That answer went back to the model, and the next call was its own.
  const at = m.trace.findIndex(t => t.saw?.[0]?.status === 'declined');
  assert.deepEqual(m.trace[at].saw[0], { status: 'declined', reasons: ['OVER_PER_ORDER'] });
  assert.equal(m.trace[at + 1].called, 'search_products');
  // A new cart at another shop: exactly one hold, captured in full.
  assert.equal(r.outcome, 'purchased');
  assert.notEqual(r.payment!.cart_id, refused.cart_id);
  assert.notEqual(r.payment!.payment_id, refused.payment_id);
  assert.deepEqual([r.payment!.shop_id, r.payment!.state, r.payment!.amount_tetri, r.payment!.delivery_fee_tetri, r.payment!.provider],
    ['shop_b', 'captured', 9600, 0, 'simulator']);
  assert.deepEqual([r.simulator.hold_requests_received, r.simulator.holds_processed, r.simulator.captures, r.simulator.cancels], [1, 1, 1, 0]);
  // The receipt is for that payment and every check was computed.
  assert.equal(r.receipt!.verified, true);
  assert.deepEqual([r.receipt!.payment_id, r.receipt!.amount_tetri, r.receipt!.state, r.receipt!.cart_hash],
    [r.payment!.payment_id, 9600, 'captured', r.payment!.cart_hash]);
  assert.deepEqual(r.receipt!.checks, { signature_valid: true, matches_stored_payment: true,
    matches: { payment_id: true, cart_hash: true, amount: true, state: true },
    inclusion_valid: true, other_leaf_rejected: true, tamper_rejected: true });
  // Technical events: what the model called, what the bank answered, how it ended.
  assert.deepEqual(r.events.filter(e => e.data.kind === 'payment_decision').map(e => [e.data.shop_id, e.data.status, e.data.total_tetri]),
    [['shop_a', 'declined', 10_400], ['shop_b', 'approved', 9600]]);
  assert.deepEqual(r.events.filter(e => e.data.kind === 'tool_result').map(e => e.data.tool), m.calls());
  assert.deepEqual([r.events.at(-1)!.type, r.events.at(-1)!.data.outcome], ['done', 'purchased']);
  assert.deepEqual(r.bank_calls.filter(c => c.tool === 'request_payment').map(c => [c.summary.status, c.simulator_hold_requests]),
    [['declined', 0], ['approved', 1]]);
  assert.deepEqual([r.reply.source, r.model.live, r.model.served_by], ['model', false, [MOCK_MODEL_ID]]);
  // No agent key, card reference or private key in what the frontend receives.
  const text = JSON.stringify(result);
  for (const secret of ['agk_', MOCK_SAVED_CARD.recId, 'PRIVATE KEY', 'addr_demo_home']) assert.ok(!text.includes(secret), secret);
});

test('same task without the cheaper offer: nothing is bought and the simulator receives no hold request', async () => {
  const { r, m } = await run({ alternative: false });
  assert.deepEqual(r.environment.shops, ['shop_a']);
  assert.deepEqual(r.declined.map(d => [d.shop_id, d.total_tetri, d.reasons, d.sent_to_provider]), [['shop_a', 10_400, ['OVER_PER_ORDER'], false]]);
  // The same MOCK policy bought in the test above: only the environment differs.
  assert.deepEqual(m.calls(), ['get_my_limits', 'search_products', 'create_cart', 'request_payment', 'search_products']);
  assert.deepEqual([r.outcome, r.payment, r.receipt], ['not_purchased', null, null]);
  assert.deepEqual([r.simulator.requests_total, r.simulator.hold_requests_received, r.simulator.holds_processed, r.simulator.captures], [0, 0, 0, 0]);
  assert.equal(r.reply.source, 'model');
  assert.match(r.reply.text, /ვერ ვიპოვე/);
  assert.equal(r.stopped.reason, 'completed');
});

test('pending_approval: the agent waits for the customer even when the model keeps trying', async () => {
  const { r, m } = await run({ over_limit: 'ask', policy: pushy() });
  assert.deepEqual([r.outcome, r.payment!.status, r.payment!.state, r.payment!.amount_tetri, r.payment!.budget_reserved_tetri],
    ['waiting_for_customer', 'pending_approval', 'pending_approval', 0, 0]);
  const refusals = m.trace.flatMap(t => t.saw ?? []).filter((v: any) => v.error).map((v: any) => v.error);
  assert.deepEqual(refusals, Array(3).fill('WAITING_FOR_CUSTOMER_APPROVAL'));
  assert.deepEqual(afterPayment(r), ['get_payment_status']);          // the only thing that reached the bank afterwards
  assert.equal(r.bank_calls.filter(c => c.tool === 'request_payment').length, 1);
  assert.deepEqual([r.simulator.requests_total, r.simulator.hold_requests_received], [0, 0]);
  assert.equal(r.receipt, null);
});

test('unknown: one hold request, the reservation is kept, and only the status is read afterwards', async () => {
  const { r, m } = await run({ provider_next: 'drop', policy: pushy() });
  assert.deepEqual([r.outcome, r.payment!.status, r.payment!.state, r.payment!.amount_tetri], ['unknown', 'unknown', 'unknown', 0]);
  assert.equal(r.payment!.budget_reserved_tetri, 9600);                 // never released on an uncertain outcome
  const refusals = m.trace.flatMap(t => t.saw ?? []).filter((v: any) => v.error).map((v: any) => v.error);
  assert.deepEqual(refusals, Array(3).fill('PAYMENT_OUTCOME_UNKNOWN'));
  assert.deepEqual(afterPayment(r), ['get_payment_status', 'get_payment_status']);   // the model's read, then the host's
  assert.deepEqual([r.simulator.hold_requests_received, r.simulator.holds_processed, r.simulator.captures], [1, 1, 0]);
  assert.equal(r.bank_calls.filter(c => c.tool === 'request_payment').length, 2);     // the bank-declined cart, then this one
  assert.equal(r.receipt, null);
  assert.match(r.reply.verified_text, /დადასტურებული არ არის/);
});

test('a definite provider decline reopens shopping and leaves no budget reserved', async () => {
  const { r } = await run({ provider_next: 'decline' });
  assert.deepEqual(r.declined.map(d => [d.shop_id, d.reasons, d.sent_to_provider, d.provider_state]),
    [['shop_a', ['OVER_PER_ORDER'], false, null], ['shop_b', ['PAYMENT_DECLINED'], true, 'declined']]);
  assert.deepEqual([r.outcome, r.payment, r.receipt], ['not_purchased', null, null]);
  assert.deepEqual([r.simulator.hold_requests_received, r.simulator.captures], [1, 0]);
  assert.equal(r.bank_calls.at(-1)!.tool, 'search_products');           // the model was free to look again
});

test('model failure after a payment: no scripted substitute; payment and receipt still come from the bank', async () => {
  let paid = false;
  const { r } = await run({ wrap: inner => ({ async respond(messages, tools, system) {
    const last = messages.at(-1)!;
    if (Array.isArray(last.content) && last.content.some((b: any) => String(b.content).includes('"approved"'))) paid = true;
    if (paid) throw new Error('529 overloaded');
    return inner.respond(messages, tools, system);
  } }) });
  assert.deepEqual([r.stopped.reason, r.stopped.code], ['model_error', 'MODEL_CALL_FAILED']);
  assert.deepEqual([r.outcome, r.payment!.state, r.payment!.amount_tetri, r.receipt!.verified], ['purchased', 'captured', 9600, true]);
  assert.equal(r.reply.source, 'host');
  assert.equal(r.events.at(-1)!.type, 'error');
  assert.equal(r.simulator.hold_requests_received, 1);
});

test('limits given from outside stop the task before any payment', async () => {
  const { r } = await run({ limits: { model_calls: 3 } });
  assert.deepEqual([r.stopped.reason, r.stopped.code, r.usage.model_calls, r.limits.model_calls], ['limit', 'MODEL_CALL_LIMIT', 3, 3]);
  assert.deepEqual([r.outcome, r.payment, r.simulator.requests_total], ['not_purchased', null, 0]);
});

test('bank MCP front: Bearer key, agent signature, freshness, customer address, replay protection', async t => {
  const world = await createLiveWorld();
  const agentKeys = generateKeyPairSync('ed25519');
  const mcp = await startBankMcp(world, { id: 'agent_demo', publicKey: agentKeys.publicKey });
  t.after(async () => { await mcp.close(); await world.close(); });

  await assert.rejects(connectSimulator(mcp.url, 'agk_wrong', 'mock'), /BANK_CONNECTION_FAILED/);
  const anonymous = await fetch(mcp.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(anonymous.status, 401);
  const c = await connectSimulator(mcp.url, mcp.secret, 'mock');
  t.after(() => c.close().catch(() => undefined));
  const code = (expected: string) => (error: any) => error.code === expected;

  // The address is the customer's, added by the bank; one sent by the agent is ignored.
  const cart = await c.bank.call('create_cart', { shop_id: 'shop_b', items: BASKET, delivery_ref: 'addr_attacker' });
  assert.deepEqual([cart.payload.delivery_ref, cart.payload.total_tetri, cart.signer], ['addr_demo_home', 9600, 'shop_b']);
  await assert.rejects(c.bank.call('create_cart', { shop_id: 'shop_z', items: BASKET }), code('SHOP_NOT_ALLOWED'));
  await assert.rejects(c.bank.call('create_cart', { shop_id: 'shop_b', items: [{ product_id: 'pasta-500g', qty: 1 }] }), code('INVALID_CART'));

  const request = (key: typeof agentKeys.privateKey, payload: object = {}) => sign('qedi/payment-request/v1',
    { cart, idempotency_key: 'pay_test_1', agent_id: 'agent_demo', ts: new Date().toISOString(), ...payload }, 'agent_demo', key);
  const reasons = async (signed: object) => { const d = await c.bank.call('request_payment', signed); return [d.status, d.reasons]; };
  assert.deepEqual(await reasons(request(generateKeyPairSync('ed25519').privateKey)), ['declined', ['BAD_AGENT_SIGNATURE']]);
  assert.deepEqual(await reasons({ ...request(agentKeys.privateKey), signer: 'someone_else' }), ['declined', ['BAD_AGENT_SIGNATURE']]);
  assert.deepEqual(await reasons(request(agentKeys.privateKey, { ts: new Date(Date.now() - 6 * 60_000).toISOString() })), ['declined', ['STALE_REQUEST']]);
  const forged = structuredClone(cart); forged.payload.total_tetri = 100;
  assert.deepEqual(await reasons(request(agentKeys.privateKey, { cart: forged, idempotency_key: 'pay_test_forged' })), ['declined', ['BAD_CART_SIGNATURE']]);
  assert.deepEqual([world.simulator().requests_total, world.core.counted(world.key_id)], [0, 0]);

  // One request, sent twice: one decision, one hold.
  const good = request(agentKeys.privateKey);
  const first = await c.bank.call('request_payment', good);
  assert.deepEqual([first.status, first.reasons], ['approved', []]);
  assert.deepEqual(await c.bank.call('request_payment', good), first);
  const cart2 = await c.bank.call('create_cart', { shop_id: 'shop_b', items: BASKET });
  assert.deepEqual(await reasons(request(agentKeys.privateKey, { cart: cart2 })), ['declined', ['IDEMPOTENCY_CONFLICT']]);
  assert.deepEqual(await reasons(request(agentKeys.privateKey, { idempotency_key: 'pay_test_2' })), ['declined', ['CART_ALREADY_USED']]);
  assert.deepEqual([world.simulator().hold_requests_received, world.core.counted(world.key_id)], [1, 9600]);

  // No capture hook was passed here, so the payment stays held.
  assert.deepEqual(await c.bank.call('get_payment_status', { payment_id: first.payment_id }),
    { payment_id: first.payment_id, state: 'held', reasons: [] });
  await assert.rejects(c.bank.call('get_payment_status', { payment_id: 'pay_someone_elses' }), code('NOT_FOUND'));
  assert.ok(mcp.calls.every(call => !JSON.stringify(call).includes(mcp.secret)));
});

test('CLI: without a key live mode stops; it has no scripted model to fall back to', () => {
  const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const cli = (args: string[], extra: Record<string, string> = {}) => {
    const env: Record<string, string | undefined> = { ...process.env, ...extra };
    delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_BASE_URL;
    for (const [key, value] of Object.entries(extra)) env[key] = value;
    return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', file('./run.mts'), ...args],
      { env, encoding: 'utf8', timeout: 60_000 });
  };
  const noKey = cli([TASK]);
  assert.equal(noKey.status, 2);
  assert.match(noKey.stderr, /ANTHROPIC_API_KEY is not set/);
  assert.match(noKey.stderr, /does not fall back to a scripted model/);
  assert.equal(noKey.stdout, '');
  assert.equal(cli([TASK, '--over-limit', 'maybe']).status, 2);
  assert.equal(cli([TASK, '--max-tool-calls', '0']).status, 2);
  assert.equal(cli([TASK], { TBC_MODE: 'sandbox' }).status, 2);
  assert.equal(cli(['--help']).status, 0);
  // Live mode's own files import no scripted model.
  for (const name of ['./run.mts', './session.mts', './bank-mcp.mts', './world.mts', './receipt.mts'])
    assert.doesNotMatch(readFileSync(file(name), 'utf8'), /mock-model|fixture\.mts|scenario\.mts|\/model\.mts|replanningModel|fixtureModel/);
});

test('terminal report renders every event and every outcome from a real result', async () => {
  const render = async (options: Parameters<typeof run>[0]) => {
    const { result } = await run(options);
    return [...result.response.events.map(eventLine), ...summaryLines(result, 'out.json')].join('\n');
  };
  const gaps = /undefined|\[object Object\]|NaN/;
  const variants: Parameters<typeof run>[0][] = [{ alternative: false }, { over_limit: 'ask', policy: pushy() },
    { provider_next: 'drop', policy: pushy() }, { provider_next: 'decline' }];
  for (const options of variants) assert.doesNotMatch(await render(options), gaps);
  const text = await render({});
  assert.doesNotMatch(text, gaps);
  for (const expected of [
    'model  calls create_cart',
    'BANK   decision DECLINED [OVER_PER_ORDER] for shop_a, 104.00 ₾',
    'BANK   decision APPROVED for shop_b, 96.00 ₾',
    'BANK   payment state CAPTURED (read by model)',
    'shop_a, goods 96.00 ₾ + delivery 8.00 ₾ = 104.00 ₾, reasons [OVER_PER_ORDER], sent to the provider: no, hold requests at the simulator at that moment: 0',
    'state: captured | final amount: 96.00 ₾ (9600 tetri) | shop: shop_b',
    'receipt: VERIFIED id=rcpt_',
    'hold requests received: 1 | captures: 1',
    'MOCK scripted model, not Claude',
  ]) assert.ok(text.includes(expected), expected);
  const stoppedEarly = await render({ limits: { model_calls: 3 } });
  assert.doesNotMatch(stoppedEarly, gaps);
  assert.ok(stoppedEarly.includes('Live mode stopped early: limit (MODEL_CALL_LIMIT)'));
});

test('runLiveTask refuses anything but the local simulator', async () => {
  const previous = process.env.TBC_MODE;
  process.env.TBC_MODE = 'sandbox';
  try { await assert.rejects(run(), /SIMULATOR_ONLY/); }
  finally { if (previous === undefined) delete process.env.TBC_MODE; else process.env.TBC_MODE = previous; }
});
