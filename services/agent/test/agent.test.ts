import { test } from "node:test";
import assert from "node:assert/strict";
import { newState, runAgent, type AgentEvent, type CallModel, type ModelReply } from "../src/agent.js";
import type { BankTools, ToolResult } from "../src/bank-client.js";
import { sign, type Cart } from "../src/shared-shim.js";

/** A fake bank that records calls. */
function fakeBank(handler: (name: string, args: Record<string, unknown>) => ToolResult) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const bank: BankTools = {
    listTools: async () => ["get_my_limits", "search_products", "get_delivery_options", "create_cart", "request_payment", "get_payment_status"]
      .map((name) => ({ name, inputSchema: { type: "object", properties: {} } })),
    call: async (name, args) => { calls.push({ name, args }); return handler(name, args); },
    close: async () => {},
  };
  return { bank, calls };
}

/** A scripted model: returns the given replies in order and records what it saw. */
function scripted(replies: ModelReply[]) {
  const seen: unknown[][] = [];
  const model: CallModel = async ({ messages }) => { seen.push(structuredClone(messages)); const r = replies.shift(); if (!r) throw new Error("no more replies"); return r; };
  return { model, seen };
}
const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input });

const cart = (): Cart => ({ id: "cart_1", shop_id: "shop_a", items: [{ product_id: "milk_1l", name: "რძე", category: "food", qty: 1, unit_price_tetri: 450 }],
  fees_tetri: 0, total_tetri: 450, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: "2099-01-01T00:00:00Z" });

test("pay_for_cart sends an agent-signed request for the cart the bank returned, and the model never sees request_payment", async () => {
  const { bank, calls } = fakeBank((name) => {
    if (name === "create_cart") return { ok: true, data: sign("qedi/cart/v1", cart(), "shop_a") };
    if (name === "request_payment") return { ok: true, data: { payment_id: "pay_1", status: "approved", reasons: [] } };
    return { ok: true, data: {} };
  });
  let toolsSeen: string[] = [];
  const { model: inner } = scripted([
    { stop_reason: "tool_use", content: [use("t1", "create_cart", { shop_id: "shop_a", items: [{ product_id: "milk_1l", qty: 1 }] })] },
    { stop_reason: "tool_use", content: [use("t2", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "გადახდილია" }] },
  ]);
  const model: CallModel = async (a) => { toolsSeen = a.tools.map((t) => t.name); return inner(a); };
  const events: AgentEvent[] = [];
  await runAgent({ message: "რძე მიყიდე", bank, model, state: newState(), emit: (e) => events.push(e) });

  assert.ok(!toolsSeen.includes("request_payment"));
  assert.ok(toolsSeen.includes("pay_for_cart"));
  const pay = calls.find((c) => c.name === "request_payment")!;
  assert.equal(pay.args.domain, "qedi/payment-request/v1");
  assert.equal(pay.args.signer, "agent_demo");
  assert.equal((pay.args.payload as { idempotency_key: string }).idempotency_key, "idem_cart_1");
  assert.equal(events.at(-1)?.type, "done");
  assert.ok(events.some((e) => e.type === "decision"));
});

test("paying the same cart twice reuses the exact same signed request (no idempotency conflict)", async () => {
  const { bank, calls } = fakeBank((name) => name === "create_cart"
    ? { ok: true, data: sign("qedi/cart/v1", cart(), "shop_a") }
    : { ok: true, data: { payment_id: "pay_1", status: "unknown", reasons: [] } });
  const { model } = scripted([
    { stop_reason: "tool_use", content: [use("a", "create_cart", { shop_id: "shop_a", items: [] })] },
    { stop_reason: "tool_use", content: [use("b", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "tool_use", content: [use("c", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
  ]);
  await runAgent({ message: "x", bank, model, state: newState(), emit: () => {} });
  const pays = calls.filter((c) => c.name === "request_payment");
  assert.equal(pays.length, 2);
  assert.deepEqual(pays[0].args, pays[1].args);
});

test("an unknown cart id and tool errors come back as is_error results, not dropped", async () => {
  const { bank } = fakeBank(() => ({ ok: false, error: { code: "OUT_OF_STOCK", message: "out" } }));
  const { model, seen } = scripted([
    { stop_reason: "tool_use", content: [use("a", "pay_for_cart", { cart_id: "nope" }), use("b", "search_products", { query: "რძე" })] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ვერ მოხერხდა" }] },
  ]);
  await runAgent({ message: "x", bank, model, state: newState(), emit: () => {} });
  const last = seen[1].at(-1) as { role: string; content: { tool_use_id: string; is_error?: boolean; content: string }[] };
  assert.equal(last.role, "user");
  assert.equal(last.content.length, 2);                      // both parallel results in one message
  assert.ok(last.content.every((r) => r.is_error === true));
  assert.match(last.content[0].content, /UNKNOWN_CART/);
});

test("the loop stops at the step cap", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: {} }));
  const model: CallModel = async () => ({ stop_reason: "tool_use", content: [use("x", "get_my_limits", {})] });
  const events: AgentEvent[] = [];
  await runAgent({ message: "x", bank, model, state: newState(), emit: (e) => events.push(e), maxSteps: 3 });
  assert.equal(events.at(-1)?.type, "error");
  assert.equal(events.filter((e) => e.type === "step" && (e.data as { input?: unknown })?.input !== undefined).length, 3);
});

test("a refusal ends the turn with an error event", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: {} }));
  const { model } = scripted([{ stop_reason: "refusal", content: [] }]);
  const events: AgentEvent[] = [];
  const state = newState();
  await runAgent({ message: "x", bank, model, state, emit: (e) => events.push(e) });
  assert.equal(events.at(-1)?.type, "error");
  assert.equal(state.history.length, 0);
});

import { fromOpenAi, toOpenAi } from "../src/gemini.js";

test("Gemini adapter maps tool calls and tool results both ways", () => {
  const msgs = toOpenAi("sys", [
    { role: "user", content: "hi" },
    { role: "assistant", content: [{ type: "text", text: "" }, { type: "tool_use", id: "c1", name: "get_my_limits", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{\"ok\":1}" }] },
  ]);
  assert.deepEqual(msgs.map((m) => m.role), ["system", "user", "assistant", "tool"]);
  const reply = fromOpenAi({ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "x", function: { name: "pay_for_cart", arguments: "{\"cart_id\":\"cart_1\"}" } }] } });
  assert.equal(reply.stop_reason, "tool_use");
  assert.deepEqual(reply.content[0], { type: "tool_use", id: "x", name: "pay_for_cart", input: { cart_id: "cart_1" } });
  assert.equal(fromOpenAi({ message: { content: "გამარჯობა" } }).stop_reason, "end_turn");
});

test("Gemini thought signatures survive the round trip", () => {
  const extra = { google: { thought_signature: "sig123" } };
  const reply = fromOpenAi({ message: { tool_calls: [{ id: "c1", function: { name: "get_my_limits", arguments: "{}" } , extra_content: extra }] } });
  const back = toOpenAi("s", [{ role: "assistant", content: reply.content }]);
  const call = (back[1] as { tool_calls: { extra_content?: unknown }[] }).tool_calls[0];
  assert.deepEqual(call.extra_content, extra);
});

import { draftRule, summarize, buildRule } from "../src/rules/rule-converter.js";

test("rule converter: model proposes, code validates and writes the Georgian summary", async () => {
  const model: CallModel = async () => ({ stop_reason: "tool_use", content: [use("r", "propose_rule", {
    categories: ["food", "pharmacy"], period: { kind: "month", budget_tetri: 30000 }, per_order_max_tetri: 10000, over_limit: "ask" })] });
  const r = await draftRule("სურსათსა და აფთიაქზე თვეში 300 ლარი, ერთ შეკვეთაზე 100", model, new Date("2026-12-05T12:00:00Z"));
  assert.ok("rule" in r);
  if ("rule" in r) {
    assert.equal(r.rule.per_order_max_tetri, 10000);
    assert.equal(r.rule.expires_at.slice(0, 10), "2027-01-04");
    assert.match(r.summary, /სურსათი, აფთიაქი · თვეში 300.00 ₾-მდე · ერთ შეკვეთაზე 100.00 ₾-მდე/);
  }
});

test("rule converter: no amount → clarification; bad fields → clarification, never a guessed rule", async () => {
  const noAmount: CallModel = async () => ({ stop_reason: "tool_use", content: [use("r", "propose_rule", { categories: ["food"], over_limit: "ask" })] });
  assert.ok("needs_clarification" in await draftRule("სურსათი იყიდე", noAmount));
  const bad: CallModel = async () => ({ stop_reason: "tool_use", content: [use("r", "propose_rule", { categories: ["weapons"], per_order_max_tetri: -5, over_limit: "ask" })] });
  assert.ok("needs_clarification" in await draftRule("x", bad));
  const asks: CallModel = async () => ({ stop_reason: "tool_use", content: [use("r", "ask_clarification", { question: "რამდენი ლარი?" })] });
  assert.deepEqual(await draftRule("x", asks), { needs_clarification: "რამდენი ლარი?" });
});

test("summary is built from the rule, not from model text", () => {
  const rule = buildRule({ categories: ["food"], per_order_max_tetri: 5000, over_limit: "decline" }, new Date("2026-12-05T00:00:00Z"));
  assert.equal(summarize(rule), "სურსათი · ერთ შეკვეთაზე 50.00 ₾-მდე, მიწოდების ჩათვლით · მაღაზია: სუპერმარკეტი „ბაზარი“ · მოქმედებს 2027-01-04-მდე · ლიმიტის გადაჭარბებისას უარი თქვას");
});
