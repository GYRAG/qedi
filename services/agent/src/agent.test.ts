import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { Cart } from "@qedi/shared";
import { sign } from "@qedi/shared/node";
import { newState, resetState, runAgent, strictSafe, type AgentEvent, type CallModel, type Message, type ModelReply, type ToolDef } from "./agent";
import type { BankTools, ToolResult } from "./bank-client";

const agentKey = generateKeyPairSync("ed25519").privateKey;
const shopKey = generateKeyPairSync("ed25519").privateKey;
const fresh = () => newState(agentKey);

/** A fake bank that records calls. */
function fakeBank(handler: (name: string, args: Record<string, unknown>) => ToolResult) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const bank: BankTools = {
    listTools: async () => ["get_my_limits", "search_products", "create_cart", "request_payment", "get_payment_status"]
      .map(name => ({ name, inputSchema: { type: "object", properties: {} } })),
    call: async (name, args) => { calls.push({ name, args }); return handler(name, args); },
    close: async () => {},
  };
  return { bank, calls };
}

/** A scripted model: returns the given replies in order and records what it saw. */
function scripted(replies: ModelReply[]) {
  const seen: Message[][] = [];
  const model: CallModel = async ({ messages }) => { seen.push(structuredClone(messages)); const r = replies.shift(); if (!r) throw new Error("no more replies"); return r; };
  return { model, seen };
}
const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input });
const end = (text: string): ModelReply => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });

const cart = (id = "cart_1"): Cart => ({ id, shop_id: "shop_a", items: [{ product_id: "milk_1l", name: "რძე", category: "food", qty: 1, unit_price_tetri: 450 }],
  fees_tetri: 0, total_tetri: 450, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: "2099-01-01T00:00:00Z" });
const signedCart = (id = "cart_1") => ({ ok: true as const, data: sign("qedi/cart/v1", cart(id), "shop_a", shopKey) });

/** Every tool_use in an assistant turn must be answered by the next user turn, and roles must alternate. */
function assertWellFormed(history: Message[]) {
  for (let i = 1; i < history.length; i++) assert.notEqual(history[i].role, history[i - 1].role, `roles repeat at ${i}`);
  history.forEach((m, i) => {
    if (m.role !== "assistant" || !Array.isArray(m.content)) return;
    const ids = (m.content as { type: string; id?: string }[]).filter(b => b.type === "tool_use").map(b => b.id);
    if (!ids.length) return;
    const next = history[i + 1]?.content as { tool_use_id: string }[] | undefined;
    assert.deepEqual(next?.map(r => r.tool_use_id), ids, `tool_use at ${i} has no matching results`);
  });
  assert.equal(history.at(-1)?.role, "assistant");
}

test("pay_for_cart sends an agent-signed request for the cart the bank returned; the model never sees request_payment", async () => {
  const { bank, calls } = fakeBank(name => {
    if (name === "create_cart") return signedCart();
    if (name === "request_payment") return { ok: true, data: { payment_id: "pay_1", status: "approved", reasons: [] } };
    return { ok: true, data: {} };
  });
  let toolsSeen: string[] = [];
  const { model: inner } = scripted([
    { stop_reason: "tool_use", content: [use("t1", "create_cart", { shop_id: "shop_a", items: [{ product_id: "milk_1l", qty: 1 }] })] },
    { stop_reason: "tool_use", content: [use("t2", "pay_for_cart", { cart_id: "cart_1" })] },
    end("გადახდილია"),
  ]);
  const model: CallModel = async a => { toolsSeen = a.tools.map(t => t.name); return inner(a); };
  const events: AgentEvent[] = [];
  await runAgent({ message: "რძე მიყიდე", bank, model, state: fresh(), emit: e => events.push(e) });

  assert.ok(!toolsSeen.includes("request_payment"));
  assert.ok(toolsSeen.includes("pay_for_cart"));
  const pay = calls.find(c => c.name === "request_payment")!;
  assert.equal(pay.args.domain, "qedi/payment-request/v1");
  assert.equal(pay.args.signer, "agent_demo");
  assert.equal((pay.args.payload as { idempotency_key: string }).idempotency_key, "idem_cart_1");
  assert.equal(events.at(-1)?.type, "done");
  assert.ok(events.some(e => e.type === "decision"));
});

test("after an unknown payment, no new payment is sent until get_payment_status resolves it", async () => {
  let status = "unknown";
  const { bank, calls } = fakeBank((name, args) => {
    if (name === "create_cart") return signedCart(String((args.items as unknown[])?.length ? "cart_2" : "cart_1"));
    if (name === "request_payment") return calls.filter(c => c.name === "request_payment").length === 1
      ? { ok: true, data: { payment_id: "pay_1", status: "unknown", reasons: [] } }
      : { ok: true, data: { payment_id: "pay_2", status: "approved", reasons: [] } };
    if (name === "get_payment_status") return { ok: true, data: { payment_id: "pay_1", state: status, reasons: [] } };
    return { ok: true, data: {} };
  });
  const { model, seen } = scripted([
    { stop_reason: "tool_use", content: [use("a", "create_cart", { shop_id: "shop_a", items: [] })] },
    { stop_reason: "tool_use", content: [use("b", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "tool_use", content: [use("c", "create_cart", { shop_id: "shop_b", items: [{ product_id: "x", qty: 1 }] })] },
    { stop_reason: "tool_use", content: [use("d", "pay_for_cart", { cart_id: "cart_2" })] },
    end("ბანკი ჯერ ამოწმებს"),
  ]);
  const state = fresh();
  await runAgent({ message: "x", bank, model, state, emit: () => {} });

  assert.equal(calls.filter(c => c.name === "request_payment").length, 1);
  const blocked = (seen[4].at(-1)!.content as { content: string; is_error?: boolean }[])[0];
  assert.equal(blocked.is_error, true);
  assert.match(blocked.content, /PAYMENT_UNRESOLVED/);
  assert.deepEqual([...state.unresolved], ["pay_1"]);

  // The bank reconciles the payment; the next attempt checks status first and goes through.
  status = "declined";
  const { model: m2 } = scripted([
    { stop_reason: "tool_use", content: [use("e", "pay_for_cart", { cart_id: "cart_2" })] },
    end("ok"),
  ]);
  await runAgent({ message: "სცადე თავიდან", bank, model: m2, state, emit: () => {} });
  assert.equal(calls.filter(c => c.name === "request_payment").length, 2);
  assert.equal(state.unresolved.size, 0);
});

test("get_payment_status called by the model also clears a resolved payment", async () => {
  const { bank } = fakeBank(name => {
    if (name === "create_cart") return signedCart();
    if (name === "request_payment") return { ok: true, data: { payment_id: "pay_1", status: "unknown", reasons: [] } };
    return { ok: true, data: { payment_id: "pay_1", state: "held", reasons: [] } };
  });
  const { model } = scripted([
    { stop_reason: "tool_use", content: [use("a", "create_cart", { shop_id: "shop_a", items: [] })] },
    { stop_reason: "tool_use", content: [use("b", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "tool_use", content: [use("c", "get_payment_status", { payment_id: "pay_1" })] },
    end("ok"),
  ]);
  const state = fresh();
  await runAgent({ message: "x", bank, model, state, emit: () => {} });
  assert.equal(state.unresolved.size, 0);
});

test("paying the same cart twice reuses the exact same signed request", async () => {
  const { bank, calls } = fakeBank(name => name === "create_cart"
    ? signedCart()
    : { ok: true, data: { payment_id: "pay_1", status: "declined", reasons: ["OVER_PER_ORDER"] } });
  const { model } = scripted([
    { stop_reason: "tool_use", content: [use("a", "create_cart", { shop_id: "shop_a", items: [] })] },
    { stop_reason: "tool_use", content: [use("b", "pay_for_cart", { cart_id: "cart_1" })] },
    { stop_reason: "tool_use", content: [use("c", "pay_for_cart", { cart_id: "cart_1" })] },
    end("ok"),
  ]);
  await runAgent({ message: "x", bank, model, state: fresh(), emit: () => {} });
  const pays = calls.filter(c => c.name === "request_payment");
  assert.equal(pays.length, 2);
  assert.deepEqual(pays[0].args, pays[1].args);
});

test("an unknown cart id and tool errors come back as is_error results, not dropped", async () => {
  const { bank } = fakeBank(() => ({ ok: false, error: { code: "OUT_OF_STOCK", message: "out" } }));
  const { model, seen } = scripted([
    { stop_reason: "tool_use", content: [use("a", "pay_for_cart", { cart_id: "nope" }), use("b", "search_products", { query: "რძე" })] },
    end("ვერ მოხერხდა"),
  ]);
  await runAgent({ message: "x", bank, model, state: fresh(), emit: () => {} });
  const last = seen[1].at(-1) as { role: string; content: { tool_use_id: string; is_error?: boolean; content: string }[] };
  assert.equal(last.role, "user");
  assert.equal(last.content.length, 2);                      // both parallel results in one message
  assert.ok(last.content.every(r => r.is_error === true));
  assert.match(last.content[0].content, /UNKNOWN_CART/);
});

test("the loop stops at the step cap and leaves a valid history", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: {} }));
  const model: CallModel = async () => ({ stop_reason: "tool_use", content: [use(`x${Math.random()}`, "get_my_limits", {})] });
  const events: AgentEvent[] = [];
  const state = fresh();
  await runAgent({ message: "x", bank, model, state, emit: e => events.push(e), maxSteps: 3 });
  assert.equal(events.at(-1)?.type, "error");
  assert.equal(events.filter(e => e.type === "step" && (e.data as { input?: unknown })?.input !== undefined).length, 3);
  assertWellFormed(state.history);
});

test("a refusal on the first call drops only the customer's message", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: {} }));
  const { model } = scripted([{ stop_reason: "refusal", content: [] }]);
  const events: AgentEvent[] = [];
  const state = fresh();
  await runAgent({ message: "x", bank, model, state, emit: e => events.push(e) });
  assert.equal(events.at(-1)?.type, "error");
  assert.equal(state.history.length, 0);
});

test("a refusal after a tool round keeps every tool_use paired with its result", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: { remaining: {} } }));
  const { model } = scripted([
    { stop_reason: "tool_use", content: [use("a", "get_my_limits", {})] },
    { stop_reason: "refusal", content: [] },
    end("გამარჯობა"),
  ]);
  const state = fresh();
  await runAgent({ message: "x", bank, model, state, emit: () => {} });
  assertWellFormed(state.history);
  assert.equal(state.history.length, 4);   // user, assistant(tool_use), user(tool_result), assistant(placeholder)

  // The conversation can continue.
  await runAgent({ message: "y", bank, model, state, emit: () => {} });
  assertWellFormed(state.history);
});

test("a model error mid-turn leaves a valid history and rethrows", async () => {
  const { bank } = fakeBank(() => ({ ok: true, data: {} }));
  let n = 0;
  const model: CallModel = async () => { if (n++ === 0) return { stop_reason: "tool_use", content: [use("a", "get_my_limits", {})] }; throw new Error("overloaded"); };
  const state = fresh();
  await assert.rejects(runAgent({ message: "x", bank, model, state, emit: () => {} }), /overloaded/);
  assertWellFormed(state.history);
});

const UNSUPPORTED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems", "$schema"];
const unsupportedKeys = (v: unknown, path = ""): string[] =>
  v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [...(UNSUPPORTED.includes(k) ? [`${path}.${k}`] : []), ...unsupportedKeys(x, `${path}.${k}`)]) : [];

test("strict bank tools reach the model without numeric or length constraints; the rest of the schema is kept", async () => {
  const schema = {
    $schema: "http://json-schema.org/draft-07/schema#", type: "object", additionalProperties: false, required: ["shop_id", "items"],
    properties: {
      shop_id: { type: "string", minLength: 1 },
      items: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", additionalProperties: false, required: ["product_id", "qty"],
        properties: { product_id: { type: "string", minLength: 1 }, qty: { type: "integer", minimum: 1, maximum: 99 } } } },
      // A property literally named "minimum" is a name, not a keyword: it stays.
      minimum: { type: "string", enum: ["a", "b"] },
    },
  };
  const bank: BankTools = { listTools: async () => [{ name: "create_cart", inputSchema: schema }], call: async () => ({ ok: true, data: {} }), close: async () => {} };
  let tools: ToolDef[] = [];
  await runAgent({ message: "x", bank, model: async a => { tools = a.tools; return end("ok"); }, state: fresh(), emit: () => {} });
  const t = tools.find(x => x.name === "create_cart")!;
  assert.equal(t.strict, true);
  assert.deepEqual(unsupportedKeys(t.input_schema).filter(p => p !== ".properties.minimum"), []);
  assert.deepEqual(t.input_schema, strictSafe(schema));
  const props = (t.input_schema as { properties: Record<string, { items?: { required: string[] }; enum?: string[] }> }).properties;
  assert.deepEqual(props.items.items?.required, ["product_id", "qty"]);
  assert.deepEqual(props.minimum.enum, ["a", "b"]);
  assert.equal((schema.properties.items as { maxItems: number }).maxItems, 50, "the bank's own schema object is not modified");
});

test("resetState clears the conversation but keeps unknown payments", () => {
  const s = fresh();
  s.history.push({ role: "user", content: "x" });
  s.unresolved.add("pay_1");
  const r = resetState(s);
  assert.deepEqual(r.history, []);
  assert.deepEqual([...r.unresolved], ["pay_1"]);
  r.unresolved.delete("pay_1");
  assert.ok(s.unresolved.has("pay_1"), "a copy, not the same set");
});
