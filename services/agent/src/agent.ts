import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { BankTools, ToolResult } from "./bank-client.js";
import { signedPaymentRequest, type PaymentRequest } from "./payment.js";
import type { Cart, Signed } from "./shared-shim.js";

export const MODEL = "claude-opus-5-5";
export const MAX_STEPS = 12;
const SYSTEM = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "prompt.md"), "utf8");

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
const PASS_THROUGH = new Set(["get_my_limits", "search_products", "get_delivery_options", "create_cart", "get_payment_status"]);

const PAY_TOOL: ToolDef = {
  name: "pay_for_cart",
  description: "Ask the bank to pay for a cart you created with create_cart. The request is signed for you. Returns the bank's Decision: approved, pending_approval, declined or unknown.",
  input_schema: { type: "object", properties: { cart_id: { type: "string" } }, required: ["cart_id"], additionalProperties: false },
  strict: true,
};

export function realModel(client = new Anthropic()): CallModel {
  const useFallback = process.env.AGENT_SERVER_FALLBACK !== "0";
  return async ({ system, tools, messages }) => {
    const params = {
      model: MODEL,
      max_tokens: 16000,
      system,
      tools,
      tool_choice: { type: "auto" },
      messages,
      output_config: { effort: "medium" },
      ...(useFallback ? { fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] } : {}),
    };
    // Cast: our minimal shapes above are a subset of the SDK's types.
    return (await client.beta.messages.create(params as never)) as unknown as ModelReply;
  };
}

/** Georgian one-liners for the console feed. */
function describe(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "get_my_limits": return "ვამოწმებ ჩემს ლიმიტებს";
    case "search_products": return `ვეძებ: „${String(input.query ?? "")}“`;
    case "get_delivery_options": return "ვამოწმებ მიწოდების დროებს";
    case "create_cart": return `ვქმნი კალათას (${(input.items as unknown[] | undefined)?.length ?? 0} პოზიცია, მიწოდება: ${String(input.delivery_slot_id ?? "ავტომატური")})`;
    case "pay_for_cart": return "ვთხოვ ბანკს გადახდას";
    case "get_payment_status": return "ვამოწმებ გადახდის სტატუსს";
    default: return name;
  }
}

export interface AgentState {
  history: Message[];
  carts: Map<string, Signed<Cart>>;                      // carts the bank returned, by id
  payRequests: Map<string, Signed<PaymentRequest>>;      // one signed request per cart, reused on retry
}
export const newState = (): AgentState => ({ history: [], carts: new Map(), payRequests: new Map() });

/** Runs one customer message through the tool loop. Plain code does no money decisions here; the bank does. */
export async function runAgent(opts: {
  message: string; bank: BankTools; model: CallModel; state: AgentState; emit: (e: AgentEvent) => void; maxSteps?: number;
}): Promise<void> {
  const { message, bank, model, state, emit } = opts;
  const maxSteps = opts.maxSteps ?? MAX_STEPS;

  const bankTools = (await bank.listTools()).filter((t) => PASS_THROUGH.has(t.name));
  const tools: ToolDef[] = [
    ...bankTools.map((t) => ({
      name: t.name, description: t.description, input_schema: t.inputSchema,
      ...(t.inputSchema.additionalProperties === false ? { strict: true } : {}),
    })),
    PAY_TOOL,
  ];

  state.history.push({ role: "user", content: message });

  for (let step = 0; step < maxSteps; step++) {
    const reply = await model({ system: SYSTEM, tools, messages: state.history });
    if (reply.stop_reason === "refusal") {
      emit({ type: "error", text: "მოდელმა ამ მოთხოვნაზე პასუხი ვერ გასცა." });
      state.history.pop(); // drop the refused turn so the conversation can continue
      return;
    }
    state.history.push({ role: "assistant", content: reply.content });

    const uses = reply.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
    if (uses.length === 0) {
      const text = reply.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n").trim();
      emit({ type: "done", text });
      return;
    }

    // All parallel tool results go back in one user message; failures are kept with is_error.
    const results = [];
    for (const u of uses) {
      emit({ type: "step", text: describe(u.name, u.input), data: { tool: u.name, input: u.input } });
      const r = await runTool(u.name, u.input, bank, state);
      if (u.name === "pay_for_cart" && r.ok) emit({ type: "decision", text: decisionText(r.data), data: r.data });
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

  emit({ type: "error", text: `შევჩერდი ${maxSteps} ნაბიჯის შემდეგ. შეამოწმეთ მოთხოვნა და სცადეთ თავიდან.` });
}

async function runTool(name: string, input: Record<string, unknown>, bank: BankTools, state: AgentState): Promise<ToolResult> {
  try {
    if (name === "pay_for_cart") {
      const cartId = String(input.cart_id ?? "");
      const cart = state.carts.get(cartId);
      if (!cart) return { ok: false, error: { code: "UNKNOWN_CART", message: `No cart ${cartId} from create_cart in this conversation` } };
      let req = state.payRequests.get(cartId);
      if (!req) { req = signedPaymentRequest(cart); state.payRequests.set(cartId, req); }
      return await bank.call("request_payment", req as unknown as Record<string, unknown>);
    }
    if (!PASS_THROUGH.has(name)) return { ok: false, error: { code: "UNKNOWN_TOOL", message: `No tool ${name}` } };
    const r = await bank.call(name, input);
    if (r.ok && name === "create_cart") {
      const signed = r.data as Signed<Cart>;
      if (signed?.payload?.id) state.carts.set(signed.payload.id, signed);
    }
    return r;
  } catch (e) {
    return { ok: false, error: { code: "TOOL_FAILED", message: e instanceof Error ? e.message : String(e) } };
  }
}

function decisionText(d: unknown): string {
  const x = d as { status?: string; reasons?: string[] };
  const reasons = x.reasons?.length ? ` (${x.reasons.join(", ")})` : "";
  switch (x.status) {
    case "approved": return "ბანკმა გადახდა დაამტკიცა";
    case "pending_approval": return `საჭიროა თქვენი დადასტურება${reasons}`;
    case "declined": return `ბანკმა გადახდა უარყო${reasons}`;
    case "unknown": return "გადახდის შედეგი ჯერ უცნობია, ხელახლა არ ვიხდი";
    default: return "ბანკის პასუხი";
  }
}
