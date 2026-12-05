import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SHOP_IDS, URLS, type Cart, type Product, type Signed } from "@qedi/shared";
import { BankError, type ShopClient } from "./ports";

// ponytail: one MCP connection per call; keep a client per shop if latency matters.
async function callShop(shop_id: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!(SHOP_IDS as readonly string[]).includes(shop_id)) throw new BankError(404, "NOT_FOUND", "Unknown shop");
  const client = new Client({ name: "qedi-bank", version: "0.1.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(URLS[shop_id as typeof SHOP_IDS[number]] + "/mcp")));
  } catch {
    throw new BankError(502, "SHOP_UNAVAILABLE", `${shop_id} isn't reachable`);
  }
  try {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text?: string }[] | undefined)?.find(c => c.type === "text")?.text;
    const body = (result.structuredContent ?? (text ? JSON.parse(text) : undefined)) as { error?: { message?: string } } | undefined;
    if (result.isError) throw new BankError(502, "SHOP_ERROR", body?.error?.message ?? `${shop_id} returned an error`);
    return body;
  } finally {
    await client.close();
  }
}

export const mcpShopClient: ShopClient = {
  async searchProducts(shop_id, query, category) {
    return ((await callShop(shop_id, "search_products", { query, category })) as { results: Product[] }).results;
  },
  async createCheckout(shop_id, items, delivery_ref) {
    return (await callShop(shop_id, "create_checkout", { items, delivery_ref })) as Signed<Cart>;
  },
  async placeOrder(shop_id, cart_id, payment_id) {
    await callShop(shop_id, "place_order", { cart_id, payment_id });
  },
};
