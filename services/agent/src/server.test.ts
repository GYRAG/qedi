import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { Cart } from "@qedi/shared";
import { sign } from "@qedi/shared/node";
import type { BankTools, ToolResult } from "./bank-client";
import type { CallModel, ModelReply } from "./agent";
import { buildAgentApp } from "./server";

const agentKey = generateKeyPairSync("ed25519").privateKey;
const shopKey = generateKeyPairSync("ed25519").privateKey;
const cart = (id: string): Cart => ({ id, shop_id: "shop_a", items: [{ product_id: "milk_1l", name: "რძე", category: "food", qty: 1, unit_price_tetri: 450 }],
  fees_tetri: 0, total_tetri: 450, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: "2099-01-01T00:00:00Z" });
const use = (id: string, name: string, input: Record<string, unknown>): ModelReply =>
  ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }] });
const end: ModelReply = { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };

test("/chat/reset keeps an unknown payment open: the agent can't pay again until the bank resolves it", async () => {
  const calls: string[] = [];
  let carts = 0;
  const bank: BankTools = {
    listTools: async () => ["get_my_limits", "search_products", "create_cart", "request_payment", "get_payment_status"]
      .map(name => ({ name, inputSchema: { type: "object", properties: {} } })),
    call: async (name): Promise<ToolResult> => {
      calls.push(name);
      if (name === "create_cart") return { ok: true, data: sign("qedi/cart/v1", cart(`cart_${++carts}`), "shop_a", shopKey) };
      if (name === "request_payment") return { ok: true, data: { payment_id: "pay_1", status: "unknown", reasons: [] } };
      if (name === "get_payment_status") return { ok: true, data: { payment_id: "pay_1", state: "unknown", reasons: [] } };
      return { ok: true, data: {} };
    },
    close: async () => {},
  };
  const replies: ModelReply[] = [
    use("a", "create_cart", { shop_id: "shop_a", items: [] }), use("b", "pay_for_cart", { cart_id: "cart_1" }), end,
    use("c", "create_cart", { shop_id: "shop_a", items: [] }), use("d", "pay_for_cart", { cart_id: "cart_2" }), end,
  ];
  const model: CallModel = async () => replies.shift()!;
  const app = buildAgentApp({ agent_id: "agent_demo", publicKeyB64u: "x", privateKey: agentKey }, { model, connect: async () => bank });

  assert.equal((await app.inject({ method: "POST", url: "/key", payload: { key_id: "key_1", secret: "agk_x" } })).statusCode, 200);
  const first = await app.inject({ method: "POST", url: "/chat", payload: { message: "იყიდე რძე" } });
  assert.match(first.body, /"status":"unknown"/);
  assert.equal((await app.inject({ method: "POST", url: "/chat/reset" })).statusCode, 200);
  const second = await app.inject({ method: "POST", url: "/chat", payload: { message: "ისევ იყიდე რძე" } });
  assert.match(second.body, /PAYMENT_UNRESOLVED/);
  assert.equal(calls.filter(c => c === "request_payment").length, 1);
});
