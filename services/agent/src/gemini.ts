// DEV ONLY: lets a teammate without a Claude key run the agent with Gemini, through Google's
// OpenAI-compatible endpoint. The team standard is Claude (AGENTS.md §7); the demo should use realModel().
import { randomUUID } from "node:crypto";
import type { CallModel, Message, ModelReply, ToolDef } from "./agent.js";

const URL_ = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

/** Gemini accepts a subset of JSON Schema: drop the keys it rejects. */
function cleanSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (s && typeof s === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === "$schema" || k === "additionalProperties" || k === "strict") continue;
      out[k] = cleanSchema(v);
    }
    return out;
  }
  return s;
}

type OaMsg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown }[] }
  | { role: "tool"; tool_call_id: string; content: string };

/** Our Anthropic-shaped history → OpenAI-shaped messages. */
export function toOpenAi(system: string, messages: Message[]): OaMsg[] {
  const out: OaMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content } as OaMsg); continue; }
    const blocks = m.content as { type: string; [k: string]: unknown }[];
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text as string).join("\n");
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({
        id: b.id as string, type: "function" as const,
        function: { name: b.name as string, arguments: JSON.stringify(b.input ?? {}) },
        // Gemini 3 needs its thought signature echoed back on the same tool call.
        ...(b.extra_content ? { extra_content: b.extra_content } : {}),
      }));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of blocks) {
        if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.tool_use_id as string, content: String(b.content) });
        else if (b.type === "text") out.push({ role: "user", content: b.text as string });
      }
    }
  }
  return out;
}

export function fromOpenAi(choice: { finish_reason?: string; message: { content?: string | null; tool_calls?: { id?: string; function: { name: string; arguments: string }; extra_content?: unknown }[] } }): ModelReply {
  const content: ModelReply["content"] = [];
  if (choice.message.content) content.push({ type: "text", text: choice.message.content });
  for (const c of choice.message.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try { input = JSON.parse(c.function.arguments || "{}"); } catch { /* bad JSON: the bank tool will report it */ }
    content.push({ type: "tool_use", id: c.id || `call_${randomUUID()}`, name: c.function.name, input, ...(c.extra_content ? { extra_content: c.extra_content } : {}) });
  }
  const hasTools = content.some((b) => b.type === "tool_use");
  return { stop_reason: hasTools ? "tool_use" : "end_turn", content };
}

export function geminiModel(apiKey: string, model = process.env.GEMINI_MODEL ?? "gemini-flash-latest"): CallModel {
  return async ({ system, tools, messages }) => {
    const res = await fetch(URL_, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: toOpenAi(system, messages),
        tools: tools.map((t: ToolDef) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: cleanSchema(t.input_schema) } })),
        tool_choice: "auto",
      }),
    });
    const body = await res.json() as { choices?: Parameters<typeof fromOpenAi>[0][]; error?: { message?: string } } | { error?: { message?: string } }[];
    if (!res.ok) {
      const err = Array.isArray(body) ? body[0]?.error : body.error;
      throw new Error(`Gemini ${res.status}: ${err?.message ?? JSON.stringify(body)}`);
    }
    const choice = (body as { choices?: Parameters<typeof fromOpenAi>[0][] }).choices?.[0];
    if (!choice) throw new Error("Gemini returned no choices");
    return fromOpenAi(choice);
  };
}
