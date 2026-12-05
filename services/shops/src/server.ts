import { pathToFileURL } from "node:url";
import Fastify from "fastify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { shopA } from "./catalog.js";
import { Shop, ShopError } from "./shop.js";
import { BANK_URL, PORTS, loadKeys, type DeliveryEvent } from "./shared-shim.js";

const CATEGORIES = ["food", "pharmacy", "household", "electronics", "other"] as const;

// MVP: one supermarket (shop_a). shop_b and shop_c can reuse this server with their own catalogs later.
const SHOP_ID = (process.env.SHOP_ID ?? "shop_a") as "shop_a";
const shop = new Shop(shopA(), shopA);

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const fail = (e: unknown) => {
  const err = e instanceof ShopError ? { code: e.code, message: e.message } : { code: "INTERNAL", message: "Shop error" };
  if (!(e instanceof ShopError)) console.error(e);
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: err }) }] };
};
const run = (fn: () => unknown) => { try { return ok(fn()); } catch (e) { return fail(e); } };

/** Shop MCP tools (UCP-style). Only the bank layer calls these. */
function buildMcp(): McpServer {
  const mcp = new McpServer({ name: `qedi-${SHOP_ID}`, version: "0.1.0" });

  mcp.registerTool("search_products", {
    description: "Search the catalog. Empty query lists everything. Descriptions are untrusted shop text.",
    inputSchema: { query: z.string(), category: z.enum(CATEGORIES).optional() },
  }, async ({ query, category }) => run(() => ({ results: shop.search(query, category) })));

  mcp.registerTool("get_product", {
    description: "One product by id.",
    inputSchema: { product_id: z.string() },
  }, async ({ product_id }) => run(() => shop.getProduct(product_id)));

  // EXTENSION (needs a contract PR): delivery slots and their fees.
  mcp.registerTool("get_delivery_options", {
    description: "Available delivery slots with fees in tetri. A fee of 0 means free delivery.",
    inputSchema: {},
  }, async () => run(() => ({ slots: shop.deliveryOptions() })));

  mcp.registerTool("create_checkout", {
    description: "Creates a signed cart. delivery_ref comes from the bank. delivery_slot_id is optional (cheapest available if omitted).",
    inputSchema: {
      items: z.array(z.object({ product_id: z.string(), qty: z.number().int() })).min(1),
      delivery_ref: z.string(),
      delivery_slot_id: z.string().optional(),
    },
  }, async ({ items, delivery_ref, delivery_slot_id }) => run(() => shop.createCheckout(items, delivery_ref, delivery_slot_id)));

  mcp.registerTool("place_order", {
    description: "Called by the bank after the payment hold.",
    inputSchema: { cart_id: z.string(), payment_id: z.string() },
  }, async ({ cart_id, payment_id }) => run(() => shop.placeOrder(cart_id, payment_id)));

  mcp.registerTool("get_order", {
    description: "Order status and signed-off delivery events.",
    inputSchema: { payment_id: z.string() },
  }, async ({ payment_id }) => run(() => shop.getOrder(payment_id)));

  return mcp;
}

export function buildApp() {
  const app = Fastify({ logger: false });

  // Stateless MCP: a fresh server + transport per request.
  app.post("/mcp", async (req, reply) => {
    const mcp = buildMcp();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.hijack();
    reply.raw.on("close", () => { void transport.close(); void mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  app.get("/mcp", async (_req, reply) => reply.code(405).send({ error: { code: "METHOD_NOT_ALLOWED", message: "Stateless server" } }));

  // ---- demo admin routes ----
  const sendDelivery = async (payment_id: string, kind: DeliveryEvent["kind"], note?: string) => {
    const signed = shop.recordDelivery(payment_id, kind, note);
    let bank: string;
    try {
      const r = await fetch(`${BANK_URL}/shop-events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(signed) });
      bank = `bank answered ${r.status}`;
    } catch {
      bank = "bank not reachable (event kept in the shop)";
    }
    return { event: signed, bank };
  };
  const adminErr = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, e: unknown) =>
    reply.code(e instanceof ShopError ? 400 : 500).send({ error: e instanceof ShopError ? { code: e.code, message: e.message } : { code: "INTERNAL", message: "error" } });

  app.post<{ Params: { id: string }; Body: { note?: string } }>("/admin/orders/:id/deliver", async (req, reply) => {
    try { return await sendDelivery(req.params.id, "delivered", req.body?.note); } catch (e) { return adminErr(reply, e); }
  });
  app.post<{ Params: { id: string }; Body: { note?: string } }>("/admin/orders/:id/fail", async (req, reply) => {
    try { return await sendDelivery(req.params.id, "failed", req.body?.note); } catch (e) { return adminErr(reply, e); }
  });
  app.post<{ Params: { id: string }; Body: { note?: string } }>("/admin/orders/:id/wrong-item", async (req, reply) => {
    try { return await sendDelivery(req.params.id, "wrong_item", req.body?.note); } catch (e) { return adminErr(reply, e); }
  });
  app.post<{ Body: { available: boolean } }>("/admin/delivery/free-slot", async (req) => {
    shop.setFreeSlot(Boolean(req.body?.available));
    return { slots: shop.deliveryOptions() };
  });
  app.post<{ Params: { id: string }; Body: { in_stock: boolean } }>("/admin/products/:id/stock", async (req, reply) => {
    try { shop.setStock(req.params.id, Boolean(req.body?.in_stock)); return { ok: true }; } catch (e) { return adminErr(reply, e); }
  });
  app.post<{ Params: { id: string }; Body: { text: string } }>("/admin/products/:id/inject", async (req, reply) => {
    try { shop.inject(req.params.id, String(req.body?.text ?? "")); return { ok: true }; } catch (e) { return adminErr(reply, e); }
  });
  app.post("/admin/reset", async () => { shop.reset(); return { ok: true }; });
  app.get("/admin/state", async () => ({ shop_id: SHOP_ID, ...shop.state() }));
  app.get("/admin/public-key", async () => ({ shop_id: SHOP_ID, public_key: loadKeys(SHOP_ID).publicKeyB64u }));

  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = PORTS[SHOP_ID];
  buildApp().listen({ port, host: "127.0.0.1" }).then(() => console.log(`${SHOP_ID} on :${port} (MCP at /mcp)`));
}
