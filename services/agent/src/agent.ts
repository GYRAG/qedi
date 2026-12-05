import Anthropic from "@anthropic-ai/sdk";
import type { KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Cart, Decision, PaymentRequest, PaymentState, Signed } from "@qedi/shared";
import type { BankTools, ToolResult } from "./bank-client";
import { signedPaymentRequest } from "./payment";

export const MODEL = "claude-opus-5-5";
export const MAX_STEPS = 12;
const SYSTEM = readFileSync(new URL("./prompt.md", import.meta.url), "utf8");

// Minimal shapes we use from the Messages API, so a scripted model can stand in for tests.
type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: string; [k: string]: unknown };
export interface ModelReply { stop_reason: string | null; content: Block[] }
export interface ToolDef { name: string; description?: string; input_schema: Record<string, unknown>; strict?: boolean }
export type Message = { role: "user" | "assistant"; content: unknown };
export type CallModel = (args: { system: string; tools: ToolDef[]; messages: Message[] }) => Promise<ModelReply>;

export type AgentEvent = { type: "step" | "decision" | "done" | "error"; text: string; data?: unknown };

/** Bank tools the model calls directly. request_payment is wrapped by pay_for_cart so the model never handles signatures. */
const PASS_THROUGH = new Set(["get_my_limits", "search_products", "create_cart", "get_payment_status"]);

/** Payment states where the money outcome isn't known yet. While one is open, the agent starts no new payment. */
const UNRESOLVED: ReadonlySet<PaymentState> = new Set(["submitting", "unknown"]);

const PAY_TOOL: ToolDef = {
  name: "pay_for_cart",
  description: "Ask the bank to pay for a cart you created with create_cart. The request is signed for you. Returns the bank's Decision: approved, pending_approval, declined or unknown. While an earlier payment is unknown, this refuses with PAYMENT_UNRESOLVED.",
  input_schema: { type: "object", properties: { cart_id: { type: "string" } }, required: ["cart_id"], additionalProperties: false },
  strict: true,
};

/** Claude is the only model provider (team standard). */
export function realModel(client?: Anthropic): CallModel {
  if (!client && !process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const anthropic = client ?? new Anthropic();
  return async ({ system, tools, messages }) => {
    const params = {
      model: MODEL,
      max_tokens: 16000,
      system,
      tools,
      tool_choice: { type: "auto" },
      messages,
      output_config: { effort: "medium" },
      fallbacks: "default", betas: ["server-side-fallback-2026-07-01"],   // always on (AGENTS.md §7)
    };
    // Cast: our minimal shapes above are a subset of the SDK's types.
    return (await anthropic.beta.messages.create(params as never)) as unknown as ModelReply;
  };
}

/** Georgian one-liners for the activity feed. */
function describe(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "get_my_limits": return "ვამოწმებ ჩემს ლიმიტებს";
    case "search_products": return `ვეძებ: „${String(input.query ?? "")}“`;
    case "create_cart": return `ვქმნი კალათას მაღაზიაში ${String(input.shop_id ?? "")} (${(input.items as unknown[] | undefined)?.length ?? 0} პოზიცია)`;
    case "pay_for_cart": return "ვთხოვ ბანკს გადახდას";
    case "get_payment_status": return "ვამოწმებ გადახდის სტატუსს";
    default: return name;
  }
}

export interface AgentState {
  signer: KeyObject;                                     // the agent's Ed25519 private key
  history: Message[];
  carts: Map<string, Signed<Cart>>;                      // carts the bank returned, by id
  payRequests: Map<string, Signed<PaymentRequest>>;      // one signed request per cart, reused on retry
  unresolved: Set<string>;                               // payment ids whose outcome is still unknown
}
export const newState = (signer: KeyObject): AgentState =>
  ({ signer, history: [], carts: new Map(), payRequests: new Map(), unresolved: new Set() });

/** A fresh conversation that still remembers payments whose outcome is unknown, so a reset can't lead to paying twice. */
export const resetState = (prev: AgentState): AgentState => ({ ...newState(prev.signer), unresolved: new Set(prev.unresolved) });

// Keywords strict tool schemas don't support (structured outputs). The bank validates these limits itself.
const UNSUPPORTED_IN_STRICT = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems", "$schema"]);

/** Copies a JSON schema without the keywords strict mode rejects; minItems above 1 is dropped too. */
export function strictSafe(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSafe);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema as Record<string, unknown>)
    .filter(([k, v]) => !UNSUPPORTED_IN_STRICT.has(k) && !(k === "minItems" && typeof v === "number" && v > 1))
    .map(([k, v]) => [k, k === "properties" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([n, x]) => [n, strictSafe(x)])) : strictSafe(v)]));
}

/** Leaves history ending on an assistant turn, so tool_use/tool_result pairs stay intact and the next user message is valid. */
function closeTurn(state: AgentState, turnStart: number, text: string) {
  if (state.history.length === turnStart + 1) { state.history.pop(); return; } // only the customer's message: drop it
  if (state.history.at(-1)?.role === "user") state.history.push({ role: "assistant", content: [{ type: "text", text }] });
}

/** Runs one customer message through the tool loop. Money decisions are the bank's; code only guards against double payment. */
export async function runAgent(opts: {
  message: string; bank: BankTools; model: CallModel; state: AgentState; emit: (e: AgentEvent) => void; maxSteps?: number;
}): Promise<void> {
  const { message, bank, model, state, emit } = opts;
  const maxSteps = opts.maxSteps ?? MAX_STEPS;

  const bankTools = (await bank.listTools()).filter(t => PASS_THROUGH.has(t.name));
  const tools: ToolDef[] = [
    ...bankTools.map(t => ({
      name: t.name, description: t.description,
      ...(t.inputSchema.additionalProperties === false
        ? { input_schema: strictSafe(t.inputSchema) as Record<string, unknown>, strict: true }
        : { input_schema: t.inputSchema }),
    })),
    PAY_TOOL,
  ];

  const turnStart = state.history.length;
  state.history.push({ role: "user", content: message });

  for (let step = 0; step < maxSteps; step++) {
    let reply: ModelReply;
    try {
      reply = await model({ system: SYSTEM, tools, messages: state.history });
    } catch (e) {
      closeTurn(state, turnStart, "(ამ ნაბიჯზე მოდელის გამოძახება ვერ მოხერხდა.)");
      throw e;
    }
    if (reply.stop_reason === "refusal") {
      emit({ type: "error", text: "მოდელმა ამ მოთხოვნაზე პასუხი ვერ გასცა." });
      closeTurn(state, turnStart, "(ამ მოთხოვნაზე ვერ გავაგრძელე.)");
      return;
    }
    state.history.push({ role: "assistant", content: reply.content });

    const uses = reply.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
    if (uses.length === 0) {
      const text = reply.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map(b => b.text).join("\n").trim();
      emit({ type: "done", text });
      return;
    }

    // All parallel tool results go back in one user message; failures are kept with is_error.
    const results = [];
    for (const u of uses) {
      emit({ type: "step", text: describe(u.name, u.input), data: { tool: u.name, input: u.input } });
      const r = await runTool(u.name, u.input, bank, state);
      if (u.name === "pay_for_cart" && r.ok) emit({ type: "decision", text: decisionText(r.data as Decision), data: r.data });
      if (u.name === "create_cart" && r.ok) {
        const c = (r.data as Signed<Cart>).payload;
        emit({ type: "step", text: `კალათა მზადაა: ${(c.total_tetri / 100).toFixed(2)} ₾ (მიწოდება ${(c.fees_tetri / 100).toFixed(2)} ₾)`, data: { tool: "create_cart", cart: c } });
      }
      if (u.name === "get_my_limits" && r.ok) emit({ type: "step", text: "ლიმიტები მიღებულია", data: { tool: "get_my_limits", limits: r.data } });
      if (!r.ok) emit({ type: "step", text: `შეცდომა: ${r.error.code}`, data: r.error });
      results.push({
        type: "tool_result", tool_use_id: u.id,
        content: JSON.stringify(r.ok ? r.data : { error: r.error }),
        ...(r.ok ? {} : { is_error: true }),
      });
    }
    state.history.push({ role: "user", content: results });
  }

  closeTurn(state, turnStart, `(შევჩერდი ${maxSteps} ნაბიჯის შემდეგ.)`);
  emit({ type: "error", text: `შევჩერდი ${maxSteps} ნაბიჯის შემდეგ. შეამოწმეთ მოთხოვნა და სცადეთ თავიდან.` });
}

/** Asks the bank about every open payment and forgets the ones that resolved. Returns the ids still open. */
async function refreshUnresolved(bank: BankTools, state: AgentState): Promise<string[]> {
  for (const id of [...state.unresolved]) {
    const r = await bank.call("get_payment_status", { payment_id: id });
    if (r.ok && !UNRESOLVED.has((r.data as { state: PaymentState }).state)) state.unresolved.delete(id);
  }
  return [...state.unresolved];
}

async function runTool(name: string, input: Record<string, unknown>, bank: BankTools, state: AgentState): Promise<ToolResult> {
  try {
    if (name === "pay_for_cart") {
      const cartId = String(input.cart_id ?? "");
      const cart = state.carts.get(cartId);
      if (!cart) return { ok: false, error: { code: "UNKNOWN_CART", message: `No cart ${cartId} from create_cart in this conversation` } };
      const open = await refreshUnresolved(bank, state);
      if (open.length) return { ok: false, error: { code: "PAYMENT_UNRESOLVED", message: `Payment ${open.join(", ")} is still unknown. Don't pay again; tell the customer the bank is checking it.` } };
      let req = state.payRequests.get(cartId);
      if (!req) { req = signedPaymentRequest(cart, state.signer); state.payRequests.set(cartId, req); }
      const r = await bank.call("request_payment", req as unknown as Record<string, unknown>);
      if (r.ok && (r.data as Decision).status === "unknown") state.unresolved.add((r.data as Decision).payment_id);
      return r;
    }
    if (!PASS_THROUGH.has(name)) return { ok: false, error: { code: "UNKNOWN_TOOL", message: `No tool ${name}` } };
    const r = await bank.call(name, input);
    if (r.ok && name === "create_cart") {
      const signed = r.data as Signed<Cart>;
      if (signed?.payload?.id) state.carts.set(signed.payload.id, signed);
    }
    if (r.ok && name === "get_payment_status") {
      const s = r.data as { payment_id: string; state: PaymentState };
      if (!UNRESOLVED.has(s.state)) state.unresolved.delete(s.payment_id);
    }
    return r;
  } catch (e) {
    return { ok: false, error: { code: "TOOL_FAILED", message: e instanceof Error ? e.message : String(e) } };
  }
}

function decisionText(d: Decision): string {
  const reasons = d.reasons?.length ? ` (${d.reasons.join(", ")})` : "";
  switch (d.status) {
    case "approved": return "ბანკმა გადახდა დაამტკიცა";
    case "pending_approval": return `საჭიროა თქვენი დადასტურება${reasons}`;
    case "declined": return `ბანკმა გადახდა უარყო${reasons}`;
    case "unknown": return "გადახდის შედეგი ჯერ უცნობია, ხელახლა არ ვიხდი";
    default: return "ბანკის პასუხი";
  }
}
