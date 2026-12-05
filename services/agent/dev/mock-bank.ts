// MOCK: a stand-in for Gari's bank layer, so the agent and shop can be tried before services/bank exists.
// Real: services/bank (owner B) with the full payment checks, budgets, reservations and TBC.
// It runs on the bank's port (:4000). Don't run it together with the real bank.
import Fastify from "fastify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { PORTS, newId, verify, type Cart, type Signed } from "../src/shared-shim.js";
import type { PaymentRequest } from "../src/payment.js";

const SHOP_URL = `http://127.0.0.1:${PORTS.shop_a}`;
const AGENT_URL = `http://127.0.0.1:${PORTS.agent}`;
const RULE = { per_order_max_tetri: 10000, period_budget_tetri: 30000, categories: ["food", "household"], shops: ["shop_a"] };
let spent = 0;
const payments = new Map<string, { payment_id: string; status: string; reasons: string[]; hash: string }>();

async function shopCall(name: string, args: Record<string, unknown>) {
  const c = new Client({ name: "mock-bank", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${SHOP_URL}/mcp`)));
  try {
    const r = await c.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0].text;
    if (r.isError) throw Object.assign(new Error("shop error"), { body: JSON.parse(text) });
    return JSON.parse(text);
  } finally { await c.close(); }
}
const getJson = async (url: string) => (await fetch(url)).json() as Promise<Record<string, string>>;

const ok = (d: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(d) }] });
const err = (code: string, message: string) => ({ isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: { code, message } }) }] });
const wrap = async (fn: () => Promise<unknown>) => {
  try { return ok(await fn()); } catch (e) {
    const body = (e as { body?: { error: { code: string; message: string } } }).body;
    return body ? err(body.error.code, body.error.message) : err("INTERNAL", String(e));
  }
};

function build() {
  const m = new McpServer({ name: "mock-bank", version: "0" });
  m.registerTool("get_my_limits", { description: "Your remaining limits (tetri).", inputSchema: {} }, async () => ok({
    summary: "სურსათი და საოჯახო ნივთები, თვეში 300 ₾, ერთ შეკვეთაზე 100 ₾ (მიწოდების ჩათვლით)",
    remaining: { per_order_tetri: RULE.per_order_max_tetri, period_tetri: RULE.period_budget_tetri - spent },
    shops: RULE.shops, expires_at: new Date(Date.now() + 30 * 864e5).toISOString(),
  }));
  m.registerTool("search_products", { description: "Search allowed shops.", inputSchema: { query: z.string(), category: z.string().optional(), max_price_tetri: z.number().int().optional() } },
    async ({ query, category, max_price_tetri }) => wrap(async () => {
      const r = await shopCall("search_products", { query, ...(category ? { category } : {}) });
      return { results: (r.results as { product_id: string; name: string; category: string; price_tetri: number; in_stock: boolean; description: string }[])
        .filter((p) => max_price_tetri === undefined || p.price_tetri <= max_price_tetri)
        .map((p) => ({ shop_id: "shop_a", product_id: p.product_id, name: p.name, category: p.category, price_tetri: p.price_tetri, in_stock: p.in_stock, untrusted_text: p.description })) };
    }));
  m.registerTool("get_delivery_options", { description: "Delivery slots and fees (tetri) for a shop.", inputSchema: { shop_id: z.string() } },
    async () => wrap(() => shopCall("get_delivery_options", {})));
  m.registerTool("create_cart", { description: "Signed cart. The bank adds your delivery address.", inputSchema: {
    shop_id: z.string(), items: z.array(z.object({ product_id: z.string(), qty: z.number().int() })), delivery_slot_id: z.string().optional() } },
    async ({ items, delivery_slot_id }) => wrap(() => shopCall("create_checkout", { items, delivery_ref: "addr_demo_home", ...(delivery_slot_id ? { delivery_slot_id } : {}) })));
  m.registerTool("request_payment", { description: "Pay for a signed cart (agent-signed request).", inputSchema: {
    domain: z.string(), payload: z.any(), signer: z.string(), sig: z.string() } },
    async (signed) => wrap(async () => {
      const s = signed as unknown as Signed<PaymentRequest>;
      const hash = JSON.stringify(s.payload);
      const prev = payments.get(s.payload.idempotency_key);
      if (prev) return prev.hash === hash ? prev : { payment_id: newId("pay"), status: "declined", reasons: ["IDEMPOTENCY_CONFLICT"] };
      const agentKey = (await getJson(`${AGENT_URL}/identity`)).public_key;
      const shopKey = (await getJson(`${SHOP_URL}/admin/public-key`)).public_key;
      const cart: Signed<Cart> = s.payload.cart;
      const reasons: string[] = [];
      if (!verify(s, agentKey)) reasons.push("BAD_AGENT_SIGNATURE");
      if (!verify(cart, shopKey)) reasons.push("BAD_CART_SIGNATURE");
      if (cart.payload.delivery_ref !== "addr_demo_home") reasons.push("DELIVERY_MISMATCH");
      let status = reasons.length ? "declined" : "approved";
      if (status === "approved" && cart.payload.total_tetri > RULE.per_order_max_tetri) { status = "pending_approval"; reasons.push("OVER_PER_ORDER"); }
      if (status === "approved") spent += cart.payload.total_tetri;
      const d = { payment_id: newId("pay"), status, reasons, ...(status === "pending_approval" ? { approval_id: newId("appr") } : {}) };
      payments.set(s.payload.idempotency_key, { ...d, hash });
      return d;
    }));
  m.registerTool("get_payment_status", { description: "State of a payment.", inputSchema: { payment_id: z.string() } },
    async ({ payment_id }) => {
      const p = [...payments.values()].find((x) => x.payment_id === payment_id);
      return p ? ok({ payment_id, state: p.status === "approved" ? "held" : p.status, reasons: p.reasons }) : err("UNKNOWN_PAYMENT", payment_id);
    });
  return m;
}

const app = Fastify();
app.post("/mcp", async (req, reply) => {
  const m = build();
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  reply.hijack();
  reply.raw.on("close", () => { void t.close(); void m.close(); });
  await m.connect(t);
  await t.handleRequest(req.raw, reply.raw, req.body);
});
app.listen({ port: PORTS.bank, host: "127.0.0.1" }).then(() => console.log(`MOCK bank on :${PORTS.bank} (not the real bank)`));
