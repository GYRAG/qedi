// Plumbing check without an API key: a scripted model drives the real agent server, MOCK bank and shop.
// It proves MCP calls, signatures and decisions; it does not test Claude's reasoning.
import { buildApp } from "../src/server.js";
import { DEMO_BASKET } from "../../shops/src/catalog.js";
import type { CallModel, ModelReply } from "../src/agent.js";

function flow(slot: string): CallModel {
  let step = 0;
  let cartId = "";
  return async ({ messages }) => {
    const last = messages.at(-1) as { content: unknown };
    if (Array.isArray(last.content)) {
      const r = (last.content as { content: string }[]).at(-1)!;
      try { const d = JSON.parse(r.content); if (d?.payload?.id) cartId = d.payload.id; } catch {}
    }
    const u = (name: string, input: Record<string, unknown>): ModelReply => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${step}`, name, input }] });
    switch (step++) {
      case 0: return u("get_my_limits", {});
      case 1: return u("get_delivery_options", { shop_id: "shop_a" });
      case 2: return u("create_cart", { shop_id: "shop_a", items: DEMO_BASKET, delivery_slot_id: slot });
      case 3: return u("pay_for_cart", { cart_id: cartId });
      default: return { stop_reason: "end_turn", content: [{ type: "text", text: "დასრულდა" }] };
    }
  };
}

for (const [label, slot] of [["free slot", "tomorrow_evening_free"], ["paid slot", "today_express"]] as const) {
  const app = buildApp({ model: flow(slot) });
  await app.inject({ method: "POST", url: "/key", payload: { key_id: "key_demo", secret: "agk_test" } });
  const res = await app.inject({ method: "POST", url: "/chat", payload: { message: "კვირის საყიდლები" } });
  const events = res.body.split("\n\n").filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, "")));
  const cart = events.find((e) => e.data?.tool === "create_cart");
  const decision = events.find((e) => e.type === "decision");
  console.log(`${label}: ${decision?.text} ->`, JSON.stringify(decision?.data));
  await app.close();
}
