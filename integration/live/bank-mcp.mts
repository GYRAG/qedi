// FIXTURE: thin MCP front for the five agent tools of AGENTS.md section 5, on loopback only.
// Real: the bank service's MCP server at :4000/mcp (owner B), which does not exist yet.
//
// This file adapts transport and nothing else. Every money decision is delegated unchanged:
//   request_payment -> requestPayment(FixtureCore, PaymentEngine): cart signature, exact total,
//     limits, reservation, idempotency, single use, then the hold through the engine;
//   get_payment_status -> the engine's stored payment and the core's stored decision.
// What it adds, because the fixture core does not supply it: the agent's Bearer key (kept only
// as a SHA-256 hash) and the agent's Ed25519 signature on the payment request.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CallToolRequestSchema, ListToolsRequestSchema, Server, StreamableHTTPServerTransport } from '../../services/agent/src/mcp-server.mts';
import { requestPayment } from '../../services/bank/src/rails/fixtures/fixture-core.mts';
import { newId, verify } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';
import type { LiveWorld } from './world.mts';

type Json = Record<string, any>;
export interface BankCallRecord {
  tool: string; ok: boolean; summary: Json;
  /** Requests the payment simulator had received when this call returned. */
  simulator_requests: number; simulator_hold_requests: number;
}
class ToolError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const object = (properties: Json, required = Object.keys(properties)) => ({ type: 'object' as const, properties, required });
const TOOLS = [
  { name: 'get_my_limits', description: 'Limits of the calling agent key.', inputSchema: object({}) },
  { name: 'search_products', description: 'Products in allowed, unflagged shops.',
    inputSchema: object({ query: { type: 'string' }, category: { type: 'string' }, max_price_tetri: { type: 'integer' } }, ['query']) },
  { name: 'create_cart', description: 'A shop-signed cart. The bank adds the customer\'s delivery_ref.',
    inputSchema: object({ shop_id: { type: 'string' }, items: { type: 'array', items: object({ product_id: { type: 'string' }, qty: { type: 'integer' } }) } }) },
  { name: 'request_payment', description: 'Signed<PaymentRequest> in, Decision out.', inputSchema: { type: 'object' as const } },
  { name: 'get_payment_status', description: 'Verified state of one payment.', inputSchema: object({ payment_id: { type: 'string' } }) },
];
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest();
const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value);

export async function startBankMcp(world: LiveWorld, agent: { id: string; publicKey: KeyObject }, options: {
  /** MOCK: runs right after a confirmed hold. Real: the shop's place_order, then capture on delivery. */
  afterHold?: (payment_id: string) => Promise<void>;
  onCall?: (record: BankCallRecord) => void;
} = {}) {
  // The secret is handed to the agent process once; only its hash stays here.
  const secret = `agk_${randomBytes(24).toString('base64url')}`;
  const secretHash = sha256(secret);
  const calls: BankCallRecord[] = [];

  async function handle(name: string, args: Json): Promise<{ result: Json; summary: Json }> {
    if (name === 'get_my_limits') {
      // FIXTURE: reads the fixture core's rule row; the core has no limits query of its own.
      const rule = world.db.prepare('SELECT per_order_max, total_budget, over_limit, shops, expires_at FROM fx_rules WHERE id=?').get(world.rule_id)!;
      const total = rule.total_budget === null ? null : Number(rule.total_budget);
      const result = {
        summary: `Up to ${(Number(rule.per_order_max) / 100).toFixed(2)} GEL per order, delivery included; over the limit: ${rule.over_limit}.`,
        remaining: { per_order_max_tetri: Number(rule.per_order_max),
          ...(total === null ? {} : { total_budget_tetri: Math.max(0, total - world.core.counted(world.key_id)) }) },
        shops: JSON.parse(String(rule.shops)) as string[], expires_at: String(rule.expires_at),
      };
      return { result, summary: { shops: result.shops } };
    }
    if (name === 'search_products') {
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 200) throw new ToolError('INVALID_ARGUMENTS', 'query is required');
      const result = world.search({ query: args.query,
        ...(typeof args.category === 'string' ? { category: args.category } : {}),
        ...(Number.isSafeInteger(args.max_price_tetri) ? { max_price_tetri: args.max_price_tetri } : {}) });
      return { result, summary: { results: result.results.length, shops: [...new Set(result.results.map(r => r.shop_id))] } };
    }
    if (name === 'create_cart') {
      const shop = world.shops.find(s => s.id === args.shop_id);
      if (!shop) throw new ToolError('SHOP_NOT_ALLOWED', 'this shop is not allowed for the key');
      if (!Array.isArray(args.items) || !args.items.length || args.items.length > 30
        || !args.items.every((i: any) => i && isId(i.product_id) && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= 99))
        throw new ToolError('INVALID_CART', 'items must be 1 to 30 lines with qty 1 to 99');
      let cart;
      // The delivery address is the customer's, added here. Whatever the agent sent for it is ignored.
      try { cart = shop.createCheckout({ items: args.items.map((i: any) => ({ product_id: i.product_id, qty: i.qty })), delivery_ref: world.delivery_ref }); }
      catch { throw new ToolError('INVALID_CART', 'unknown product for this shop'); }
      return { result: cart, summary: { cart_id: cart.payload.id, shop_id: shop.id, fees_tetri: cart.payload.fees_tetri, total_tetri: cart.payload.total_tetri } };
    }
    if (name === 'request_payment') {
      const p = args?.payload;
      const refuse = (reason: string) => {
        const decision = { payment_id: newId('pay'), status: 'declined', reasons: [reason] };
        return { result: decision, summary: { status: 'declined', reasons: [reason] } };
      };
      // Agent authentication. Nothing is stored and nothing reaches the core or the provider on failure.
      if (!p || args.signer !== agent.id || p.agent_id !== agent.id
        || !verify(args as any, 'qedi/payment-request/v1', agent.publicKey)) return refuse('BAD_AGENT_SIGNATURE');
      const age = Date.now() - Date.parse(String(p.ts));
      if (!Number.isFinite(age) || age > 5 * 60_000 || age < -60_000) return refuse('STALE_REQUEST');
      if (!isId(p.idempotency_key)) return refuse('INVALID_CART');
      // Bank code decides: FixtureCore.decide() reserves or refuses, the engine sends the hold.
      const decision = await requestPayment(world.core, world.engine, { cart: p.cart, idempotency_key: p.idempotency_key, key_id: world.key_id });
      if (decision.status === 'approved' && options.afterHold && world.engine.getPayment(decision.payment_id)?.state === 'held') {
        try { await options.afterHold(decision.payment_id); }
        catch { /* The capture's outcome is read from the engine's record, never assumed. */ }
      }
      return { result: decision, summary: { payment_id: decision.payment_id, status: decision.status, reasons: decision.reasons } };
    }
    if (name === 'get_payment_status') {
      if (!isId(args.payment_id)) throw new ToolError('INVALID_ARGUMENTS', 'payment_id is required');
      const order = world.db.prepare('SELECT key_id FROM fx_orders WHERE payment_id=?').get(args.payment_id);
      if (!order || order.key_id !== world.key_id) throw new ToolError('NOT_FOUND', 'no such payment for this key');
      const decision = world.core.decision(args.payment_id);
      const payment = world.engine.getPayment(args.payment_id);
      // No engine record: nothing was sent to the provider, so the core's decision is the state.
      const state = payment ? (payment.unresolved_operation ? 'unknown' : payment.state)
        : decision.status === 'pending_approval' ? 'pending_approval' : decision.status === 'declined' ? 'declined' : 'reserved';
      const result = { payment_id: args.payment_id, state, reasons: decision.reasons };
      return { result, summary: { payment_id: args.payment_id, state } };
    }
    throw new ToolError('TOOL_UNKNOWN', 'unknown tool');
  }

  const server = new Server({ name: 'qedi-bank-fixture', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const tool = request.params.name;
    const sim = () => { const s = world.simulator(); return { simulator_requests: s.requests_total, simulator_hold_requests: s.hold_requests_received }; };
    try {
      const { result, summary } = await handle(tool, (request.params.arguments ?? {}) as Json);
      const record = { tool, ok: true, summary, ...sim() };
      calls.push(record); options.onCall?.(record);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
    } catch (error) {
      // AGENTS.md: a tool error is isError with { error: { code, message } } as text.
      const code = error instanceof ToolError ? error.code : 'INTERNAL';
      const record = { tool, ok: false, summary: { error: code }, ...sim() };
      calls.push(record); options.onCall?.(record);
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code,
        message: error instanceof ToolError ? error.message : 'internal error' } }) }] };
    }
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  await server.connect(transport);

  const http = createServer(async (req, res) => {
    const reject = (status: number, code: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code, message: code } }));
    };
    if (new URL(req.url ?? '/', 'http://bank').pathname !== '/mcp') return reject(404, 'NOT_FOUND');
    const presented = /^Bearer (agk_[A-Za-z0-9_-]{1,200})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!presented || !timingSafeEqual(sha256(presented), secretHash)) return reject(401, 'KEY_UNKNOWN');
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 256 * 1024) return reject(413, 'TOO_LARGE'); chunks.push(chunk); }
      const text = Buffer.concat(chunks).toString('utf8');
      await transport.handleRequest(req, res, text ? JSON.parse(text) : undefined);
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(0, '127.0.0.1', resolve); });
  const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
  return {
    url, secret, calls,
    close: async () => {
      await server.close().catch(() => undefined);
      http.closeAllConnections();
      await new Promise<void>(resolve => http.close(() => resolve()));
    },
  };
}
