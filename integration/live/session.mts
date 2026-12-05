// One live shopping task, end to end, in one process:
//   LiveShoppingAgent -> MCP client (Streamable HTTP, Bearer) -> fixture bank MCP front ->
//   FixtureCore (PaymentAuthority) -> PaymentEngine -> TbcClient -> loopback MockTbc,
//   then the Rust receipt engine for the captured payment.
// The model is injected: run.mts passes the real Anthropic adapter, tests pass a MOCK script.
// LOCAL SIMULATOR only: a fresh in-memory database, in-memory keys and free loopback ports per task.
import { generateKeyPairSync } from 'node:crypto';
import { connectSimulator } from '../../services/agent/src/adapters.mts';
import type { Model, ObjectValue } from '../../services/agent/src/agent.mts';
import { LiveShoppingAgent } from '../../services/agent/src/live-agent.mts';
import type { LiveEvent, LiveLimits } from '../../services/agent/src/live-agent.mts';
import { newId, sign } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';
import { startBankMcp } from './bank-mcp.mts';
import type { BankCallRecord } from './bank-mcp.mts';
import { issueVerifiedReceipt } from './receipt.mts';
import { createLiveWorld } from './world.mts';

export interface LiveTaskOptions {
  message: string;
  model: Model;
  /** What produced the tool choices, for the record: a live model id or a MOCK label. */
  model_label: { live: boolean; requested: string };
  /** false: the shop with free delivery is removed from the environment. */
  alternative?: boolean;
  over_limit?: 'ask' | 'decline';
  /** Simulator switch for the next hold: "drop" loses the response after the hold happened. */
  provider_next?: 'ok' | 'drop' | 'decline';
  /** MOCK fulfilment: capture right after a confirmed hold. Default true. */
  capture_after_hold?: boolean;
  limits?: Partial<LiveLimits>;
  describeModelError?: (error: unknown) => { code: string; message: string };
  onEvent?: (event: LiveEvent) => void;
  /** The bank front's own record of each tool call, with the simulator's request counters at that moment. */
  onBankCall?: (record: BankCallRecord) => void;
}

const AGENT_ID = 'agent_demo';

export async function runLiveTask(options: LiveTaskOptions) {
  if (process.env.TBC_MODE && process.env.TBC_MODE !== 'mock') throw new Error('SIMULATOR_ONLY');
  const world = await createLiveWorld({ alternative: options.alternative, over_limit: options.over_limit });
  const agentKeys = generateKeyPairSync('ed25519'); // MOCK: in-memory agent identity. Real: loadKeys("agent_demo").
  const bankKeys = generateKeyPairSync('ed25519');  // MOCK: in-memory bank receipt key. Real: loadKeys("bank").
  const bankView: BankCallRecord[] = [];
  const mcp = await startBankMcp(world, { id: AGENT_ID, publicKey: agentKeys.publicKey }, {
    // MOCK: the shop "delivers" at once, so the hold is captured in full straight away.
    // Real: place_order, then capture on the shop's signed delivery event.
    afterHold: options.capture_after_hold === false ? undefined : async payment_id => {
      await world.engine.apply(world.core.command(payment_id, 'capture', newId('pay')));
    },
    onCall: record => { bankView.push(record); try { options.onBankCall?.(record); } catch { /* a listener must not break the task */ } },
  });
  let connection: Awaited<ReturnType<typeof connectSimulator>> | undefined;
  try {
    connection = await connectSimulator(mcp.url, mcp.secret, 'mock');
    if (options.provider_next && options.provider_next !== 'ok') world.sim.next(options.provider_next, 'execution');
    const idempotency = new Map<string, string>();
    const agent = new LiveShoppingAgent(connection.bank, options.model, {
      async preparePayment(cart) {
        let key = idempotency.get(cart.payload.id);
        if (!key) { key = newId('pay'); idempotency.set(cart.payload.id, key); }
        return sign('qedi/payment-request/v1', { cart, idempotency_key: key, agent_id: AGENT_ID, ts: new Date().toISOString() },
          AGENT_ID, agentKeys.privateKey);
      },
    }, { limits: options.limits, describeModelError: options.describeModelError, onEvent: options.onEvent });
    const result = await agent.run(options.message);

    // Bank-side facts, read from the committed records after the agent has finished.
    const order = (payment_id: string) => world.core.orderView(world.engine, payment_id);
    const declined = result.declined.map(attempt => {
      const view = attempt.payment_id ? order(attempt.payment_id) : undefined;
      const call = bankView.find(c => c.tool === 'request_payment' && c.summary.payment_id === attempt.payment_id);
      return { payment_id: attempt.payment_id ?? null, cart_id: attempt.cart_id, shop_id: attempt.shop_id,
        goods_tetri: view?.order.goods_total_tetri ?? null, delivery_fee_tetri: view?.order.delivery_fee_tetri ?? null,
        total_tetri: view?.order.total_tetri ?? attempt.total_tetri, reasons: attempt.reasons,
        // false: this request never reached the payment engine or the provider.
        sent_to_provider: !!view?.payment, provider_state: view?.payment?.state ?? null,
        simulator_hold_requests_when_decided: call?.simulator_hold_requests ?? null };
    });
    let payment: ObjectValue | null = null;
    let receipt: ObjectValue | null = null;
    if (result.payment?.payment_id) {
      const view = order(result.payment.payment_id);
      const stored = view.payment;
      payment = {
        payment_id: view.payment_id, status: view.decision.status,
        state: stored ? (stored.unresolved_operation ? 'unknown' : stored.state) : view.decision.status,
        shop_id: view.order.merchant_id, cart_id: view.order.cart_id, cart_hash: view.order.cart_hash,
        goods_tetri: view.order.goods_total_tetri, delivery_fee_tetri: view.order.delivery_fee_tetri,
        authorized_tetri: stored?.authorized_tetri ?? null, held_tetri: stored?.held_tetri ?? null,
        // The final amount: what the provider confirmed as captured, as the engine stored it.
        amount_tetri: stored?.captured_tetri ?? 0, refunded_tetri: stored?.refunded_tetri ?? 0, currency: 'GEL',
        budget_reserved_tetri: world.core.counted(world.key_id), provider: stored?.provider.label ?? null,
      };
      if (stored?.state === 'captured' && !stored.unresolved_operation) {
        try { receipt = issueVerifiedReceipt(world, view.payment_id, bankKeys); }
        catch { receipt = { verified: false, error: 'RECEIPT_ENGINE_FAILED',
          detail: 'Build it first: cargo build --locked --offline in services/receipt-engine.' }; }
      }
    } else if (result.payment) {
      // The bank's answer was lost before a payment id arrived: nothing can be looked up.
      payment = { payment_id: null, status: 'unknown', state: 'unknown', cart_id: result.payment.cart_id,
        shop_id: result.payment.shop_id, amount_tetri: 0, currency: 'GEL', budget_reserved_tetri: world.core.counted(world.key_id) };
    }
    const sim = world.simulator();
    return {
      request: { message: options.message },
      response: {
        outcome: result.outcome,
        reply: result.reply,
        payment, receipt, declined,
        stopped: result.stopped,
        model: { ...options.model_label, served_by: result.served_by },
        usage: result.usage, limits: result.limits,
        simulator: { label: 'LOCAL SIMULATOR, no real money', hold_requests_received: sim.hold_requests_received,
          holds_processed: sim.holds_processed, captures: sim.captures, cancels: sim.cancels, requests_total: sim.requests_total },
        environment: { shops: world.shops.map(shop => shop.id), alternative_available: options.alternative !== false,
          bank_per_order_limit_tetri: world.per_order_max_tetri, over_limit: world.over_limit },
        bank_calls: bankView,
        events: result.events,
      },
    };
  } finally {
    await connection?.close().catch(() => undefined);
    await mcp.close();
    await world.close();
  }
}
export type LiveTaskResult = Awaited<ReturnType<typeof runLiveTask>>;
