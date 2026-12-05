import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ShoppingAgent, type Bank, type Host, type ObjectValue } from '../services/agent/src/agent.mts';
import { createWorld, DEMO_BASKET, DEMO_ADDRESS } from '../services/bank/src/rails/fixtures/world.mts';
import { requestPayment } from '../services/bank/src/rails/fixtures/fixture-core.mts';
import { hashOf, newId, sign, verify } from '../services/bank/src/rails/fixtures/fixture-shared.mts';
import { signReceipt, inspectReceipt, proveReceipt, verifyInclusion } from '../services/receipt-engine/receipt.mjs';
import { replanningModel } from './model.mts';

// MOCK: bank tool bridge/customer identity, catalog discovery and delivery-slot selection.
// Real bank MCP/core is unavailable. Reuses FixtureCore's PaymentAuthority and the real
// PaymentEngine -> TbcClient -> loopback MockTbc. No existing demo is invoked.
export async function runScenario(lostResponse = false) {
  const w = await createWorld({ per_order_max_tetri: 10_000, over_limit: 'decline' });
  const trace: ObjectValue[] = [];
  const carts: ObjectValue[] = [];
  const declines: ObjectValue[] = [];
  const task = newId('agent');
  const agentKeys = generateKeyPairSync('ed25519'); // MOCK ephemeral agent identity
  const bankKeys = generateKeyPairSync('ed25519'); // MOCK ephemeral trusted bank key
  let delivery: 'paid' | 'free_slot' = 'paid';
  let paymentId = '';
  w.db.exec('CREATE TABLE integration_task_claims (task TEXT PRIMARY KEY)');
  const intentKeys = new Map<string, string>();
  const host: Host = {
    max_tetri: 10_000,
    async recordBudgetDecline(cart) {
      const d = w.core.decide({ cart: cart as any, key_id: w.key_id, idempotency_key: `quote:${cart.payload.id}` });
      assert.equal(d.status, 'declined');
      assert.deepEqual(d.reasons, ['OVER_PER_ORDER']);
      const view = w.core.orderView(w.engine, d.payment_id);
      declines.push({ payment_id: d.payment_id, cart_id: view.order.cart_id,
        goods_tetri: view.order.goods_total_tetri, delivery_tetri: view.order.delivery_fee_tetri,
        total_tetri: view.order.total_tetri, reasons: d.reasons,
        provider_holds: w.sim.stats.execution, provider_requests: w.sim.requests.length });
      assert.equal(w.sim.stats.execution, 0);
      assert.equal(w.sim.requests.length, 0);
      return { reasons: d.reasons };
    },
    async preparePayment(cart) {
      let idem = intentKeys.get(cart.payload.id);
      if (!idem) { idem = newId('pay'); intentKeys.set(cart.payload.id, idem); }
      return sign('qedi/payment-request/v1', { cart, idempotency_key: idem, agent_id: task, ts: new Date().toISOString() }, 'agent_demo', agentKeys.privateKey);
    },
    async claimSubmission() { w.db.prepare('INSERT INTO integration_task_claims VALUES (?)').run(task); }
  };
  const bank: Bank = { async call(name, args) {
    trace.push({ name });
    if (name === 'get_my_limits') return { shops: [w.shop.id], expires_at: new Date(Date.now() + 600_000).toISOString() };
    if (name === 'search_products') {
      // MOCK: requested free-slot search selects an available fixture delivery offer.
      // This is not a new public tool or a production guarantee about delivery times.
      delivery = String(args.query).includes('უფასო') ? 'free_slot' : 'paid';
      const preview = w.shop.createCheckout({ items: DEMO_BASKET, delivery, delivery_ref: DEMO_ADDRESS });
      return { results: preview.payload.items.map(p => ({ shop_id: w.shop.id, product_id: p.product_id,
        name: p.name, category: p.category, price_tetri: p.unit_price_tetri, in_stock: true,
        untrusted_text: delivery === 'paid' ? 'მიწოდება 800 თეთრი' : 'ხელმისაწვდომია უფასო მიწოდება' })) };
    }
    if (name === 'create_cart') {
      assert.equal(args.shop_id, w.shop.id);
      const cart = w.shop.createCheckout({ items: args.items, delivery, delivery_ref: DEMO_ADDRESS });
      carts.push(cart);
      trace.at(-1)!.cart_id = cart.payload.id;
      trace.at(-1)!.total_tetri = cart.payload.total_tetri;
      return cart;
    }
    if (name === 'request_payment') {
      assert.equal(verify(args as any, 'qedi/payment-request/v1', agentKeys.publicKey), true);
      assert.equal(args.payload.agent_id, task);
      const d = await requestPayment(w.core, w.engine, { cart: args.payload.cart,
        idempotency_key: args.payload.idempotency_key, key_id: w.key_id });
      paymentId = d.payment_id;
      trace.at(-1)!.status = d.status;
      return d;
    }
    if (name === 'get_payment_status') {
      assert.equal(args.payment_id, paymentId);
      const p = w.engine.getPayment(paymentId)!;
      const state = p.unresolved_operation ? 'unknown' : p.state;
      trace.at(-1)!.state = state;
      return { payment_id: paymentId, state, reasons: [] };
    }
    throw new Error('TOOL_UNKNOWN');
  } };
  try {
    if (lostResponse) w.sim.next('drop');
    const model = replanningModel();
    const agent = new ShoppingAgent(bank, model.model, host);
    const result = await agent.run('ბრინჯი 5 კგ, ზეითუნის ზეთი 1 ლ და ორი 500 გ ყავა მიყიდე, მიწოდებიანად 100 ლარამდე');
    assert.equal(declines.length, 1);
    assert.deepEqual([declines[0].goods_tetri, declines[0].delivery_tetri, declines[0].total_tetri], [9600, 800, 10400]);
    assert.equal(carts.length, 2);
    assert.notEqual(carts[0].payload.id, carts[1].payload.id);
    assert.notEqual(hashOf(carts[0].payload), hashOf(carts[1].payload));
    assert.equal(carts[1].payload.total_tetri, 9600);
    assert.equal(w.sim.stats.execution, 1);
    if (lostResponse) {
      assert.equal(result.state, 'unknown');
      await agent.checkStatus();
      assert.equal(w.core.counted(w.key_id), 9600);
      assert.equal(w.core.orderView(w.engine, paymentId).receipts.length, 0);
      assert.equal(trace.filter(t => t.name === 'request_payment').length, 1);
      assert.equal(trace.filter(t => t.name === 'get_payment_status').length, 2);
      assert.equal(w.sim.stats.execution, 1);
      return { scenario: 'unknown', state: result.state, provider_holds: w.sim.stats.execution,
        status_reads: 2, trace, agent_tools: model.trace };
    }
    assert.equal(result.state, 'held');
    const capture = await w.engine.apply(w.core.command(paymentId, 'capture', newId('pay')));
    assert.equal(capture.state, 'captured');
    const view = w.core.orderView(w.engine, paymentId);
    const payment = view.payment!;
    const row = view.receipts.find(r => r.state === 'captured')!;
    // Receipt data is read back from committed bank records, never hardcoded demo totals.
    const storedOrder = w.db.prepare('SELECT cart_json, cart_hash FROM fx_orders WHERE payment_id=?').get(paymentId)!;
    const storedRule = w.db.prepare('SELECT * FROM fx_rules WHERE id=?').get(w.rule_id)!;
    // Hash public authorization policy, excluding the private funding reference.
    const ruleEvidence = { id: storedRule.id, customer: storedRule.customer, per_order_max: storedRule.per_order_max,
      total_budget: storedRule.total_budget, over_limit: storedRule.over_limit, shops: JSON.parse(String(storedRule.shops)),
      delivery_ref: storedRule.delivery_ref, expires_at: storedRule.expires_at };
    const payload = { id: row.id, seq: row.seq, payment_id: payment.payment_id,
      cart_hash: String(storedOrder.cart_hash), rule_hash: hashOf(ruleEvidence), amount_tetri: payment.captured_tetri,
      state: payment.state, at: row.at };
    assert.equal(payload.payment_id, paymentId);
    assert.equal(payload.cart_hash, hashOf(JSON.parse(String(storedOrder.cart_json))));
    assert.equal(payload.cart_hash, hashOf(carts[1].payload));
    assert.equal(payload.amount_tetri, row.amount_tetri);
    assert.equal(payload.amount_tetri, carts[1].payload.total_tetri);
    assert.equal(payload.state, row.state);
    const receipt = signReceipt(payload, bankKeys.privateKey);
    w.db.exec('CREATE TABLE integration_signed_receipts (id TEXT PRIMARY KEY, envelope TEXT NOT NULL)');
    w.db.prepare('INSERT INTO integration_signed_receipts VALUES (?,?)').run(payload.id, JSON.stringify(receipt));
    const storedReceipt = JSON.parse(String(w.db.prepare('SELECT envelope FROM integration_signed_receipts WHERE id=?').get(payload.id)!.envelope));
    const inspected = inspectReceipt(storedReceipt, bankKeys.publicKey);
    const heldRow = view.receipts.find(r => r.state === 'held')!;
    const heldReceipt = signReceipt({ ...payload, id: heldRow.id, seq: heldRow.seq,
      amount_tetri: heldRow.amount_tetri, state: heldRow.state, at: heldRow.at }, bankKeys.privateKey);
    const proof = proveReceipt([heldReceipt, storedReceipt], 1, bankKeys.publicKey);
    assert.equal(verifyInclusion(heldReceipt, proof.steps, proof.root, bankKeys.publicKey), false);
    assert.equal(verifyInclusion(storedReceipt, proof.steps, proof.root, bankKeys.publicKey), true);
    assert.throws(() => inspectReceipt({ ...storedReceipt, payload: { ...payload, amount_tetri: 10400 } }, bankKeys.publicKey), /Invalid bank receipt signature/);
    const refundId = newId('pay');
    w.core.confirmRefund({ payment_id: paymentId, amount_tetri: payment.captured_tetri, analyst_id: 'analyst_fixture' });
    const command = w.core.command(paymentId, 'refund', refundId, payment.captured_tetri);
    const refund = await w.engine.apply(command);
    const repeat = await w.engine.apply(command);
    assert.equal(repeat.replayed, true);
    assert.equal(refund.refundedTetri, payment.captured_tetri);
    assert.equal(w.sim.stats.cancel, 1);
    const final = w.engine.getPayment(paymentId)!;
    assert.equal(final.refunded_tetri, 9600);
    return { scenario: 'purchase', first_quote: declines[0], second_cart_id: carts[1].payload.id,
      captured_tetri: payment.captured_tetri, provider_holds: w.sim.stats.execution,
      provider_captures: w.sim.stats.completion, provider_refunds: w.sim.stats.cancel,
      refunded_tetri: final.refunded_tetri, receipt: storedReceipt, receipt_fingerprint: inspected.fingerprint,
      receipt_sources: { payment_id: payment.payment_id, cart_hash: view.order.cart_hash,
        amount_tetri: row.amount_tetri, state: row.state }, proof,
      signature_valid: true, proof_valid: true, tampering_rejected: true,
      trace, agent_tools: model.trace };
  } finally { await w.close(); }
}
