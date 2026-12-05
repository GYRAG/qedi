// Georgian text → rule draft for POST /api/rules/draft (AGENTS.md §5).
// The model only proposes fields. Code validates them, builds the Rule and writes the summary,
// so the customer reads exactly what POST /api/rules will enforce.
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { CATEGORIES, CUSTOMER_ID, SHOP_IDS, newId, type Rule } from "@qedi/shared";
import { hashOf } from "@qedi/shared/node";
import { summarize } from "../summary";

export const MODEL = "claude-opus-5-5";
const SYSTEM = readFileSync(new URL("./rule-draft.md", import.meta.url), "utf8");
const DAY_MS = 864e5;

// Minimal Messages API shapes, so tests can pass a scripted model.
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown } | { type: string };
export interface ModelReply { stop_reason: string | null; content: Block[] }
export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown>; strict: true }
export type CallModel = (args: { system: string; tools: ToolDef[]; messages: { role: "user"; content: string }[] }) => Promise<ModelReply>;

export type DraftResult = { rule: Rule; summary: string; rule_hash: string } | { needs_clarification: string };

const tetri = z.number().int().min(1).max(100_000_000);   // up to 1,000,000 ₾
const Proposal = z.strictObject({
  categories: z.array(z.enum(CATEGORIES)).min(1),
  total_budget_tetri: tetri.optional(),
  period: z.strictObject({ kind: z.enum(["week", "month"]), budget_tetri: tetri }).optional(),
  per_order_max_tetri: tetri.optional(),
  category_budgets_tetri: z.partialRecord(z.enum(CATEGORIES), tetri).optional(),
  expires_in_days: z.number().int().min(1).max(365).optional(),
  over_limit: z.enum(["ask", "decline"]),
}).refine(p => p.total_budget_tetri !== undefined || p.period !== undefined, "Set a total or a period budget");
type Proposal = z.infer<typeof Proposal>;
const Clarification = z.strictObject({ question: z.string().min(1).max(300) });

// No minimum/maximum here: strict tool schemas don't support numeric constraints. Zod checks them in code.
const amount = { type: "integer" };
const PROPOSE_TOOL: ToolDef = {
  name: "propose_rule",
  description: "Propose the spending rule you understood. Amounts in tetri (1 ₾ = 100 tetri). Needs total_budget_tetri or period.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      categories: { type: "array", items: { type: "string", enum: [...CATEGORIES] }, minItems: 1 },
      total_budget_tetri: amount,
      period: {
        type: "object", additionalProperties: false, required: ["kind", "budget_tetri"],
        properties: { kind: { type: "string", enum: ["week", "month"] }, budget_tetri: amount },
      },
      per_order_max_tetri: { ...amount, description: "Max for one order, delivery included" },
      category_budgets_tetri: {
        type: "object", additionalProperties: false,
        properties: Object.fromEntries(CATEGORIES.map(c => [c, amount])),
      },
      expires_in_days: { type: "integer", description: "1 to 365" },
      over_limit: { type: "string", enum: ["ask", "decline"] },
    },
    required: ["categories", "over_limit"],
  },
};
const CLARIFY_TOOL: ToolDef = {
  name: "ask_clarification",
  description: "Ask one short question in Georgian when there is no total or period budget, or the text is unclear.",
  strict: true,
  input_schema: { type: "object", additionalProperties: false, properties: { question: { type: "string" } }, required: ["question"] },
};

const ASK_AGAIN = "ვერ გავიგე. დამიწერეთ, რაზე და რამდენის დახარჯვა შეუძლია ასისტენტს, მაგალითად: „სურსათზე თვეში 300 ლარი, ერთ შეკვეთაზე 100“.";
const NEEDS_BUDGET = "რა თანხამდე შეუძლია ასისტენტს დახარჯვა სულ ან თვეში/კვირაში? მარტო ერთი შეკვეთის ლიმიტი საკმარისი არ არის.";

export function claudeRuleModel(client?: Anthropic): CallModel {
  if (!client && !process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  const anthropic = client ?? new Anthropic();
  return async ({ system, tools, messages }) => {
    const params = {
      model: MODEL, max_tokens: 16000, system, tools, messages,
      tool_choice: { type: "auto" },
      output_config: { effort: "medium" },
      fallbacks: "default", betas: ["server-side-fallback-2026-07-01"],
    };
    // Cast: the minimal shapes above are a subset of the SDK's types.
    return (await anthropic.beta.messages.create(params as never)) as unknown as ModelReply;
  };
}

// MOCK: the demo saved card. Real: the rec_id TBC returns after the customer saves a card on TBC's page.
export const DEMO_FUNDING: Rule["funding"] = { kind: "tbc_saved_card", rec_id: "rec_demo", masked: "•••• 4417" };

/**
 * Builds the full Rule, so the hash returned here is the hash POST /api/rules computes for the same rule.
 * The bank passes `funding` from the customer's stored card, so the hash covers the card the payment will use.
 */
export function buildRule(p: Proposal, now = new Date(), funding: Rule["funding"] = DEMO_FUNDING): Rule {
  const created_at = now.toISOString();
  return {
    id: newId("rule"),
    customer_id: CUSTOMER_ID,
    funding,
    ...(p.total_budget_tetri !== undefined ? { total_budget_tetri: p.total_budget_tetri } : {}),
    ...(p.period ? { period: p.period } : {}),
    ...(p.per_order_max_tetri !== undefined ? { per_order_max_tetri: p.per_order_max_tetri } : {}),
    categories: [...new Set(p.categories)],
    ...(p.category_budgets_tetri && Object.keys(p.category_budgets_tetri).length ? { category_budgets_tetri: p.category_budgets_tetri } : {}),
    shops: [...SHOP_IDS],
    expires_at: new Date(now.getTime() + (p.expires_in_days ?? 30) * DAY_MS).toISOString(),
    over_limit: p.over_limit,
    created_at,
  };
}

export async function draftRule(text: string, model: CallModel, now = new Date(), funding: Rule["funding"] = DEMO_FUNDING): Promise<DraftResult> {
  const reply = await model({ system: SYSTEM, tools: [PROPOSE_TOOL, CLARIFY_TOOL], messages: [{ role: "user", content: text }] });

  // stop_reason first: a refusal or a plain-text answer carries no rule.
  if (reply.stop_reason !== "tool_use") return { needs_clarification: ASK_AGAIN };
  const uses = reply.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
  if (uses.length !== 1) return { needs_clarification: ASK_AGAIN };
  const [use] = uses;

  if (use.name === "ask_clarification") {
    const q = Clarification.safeParse(use.input);
    return { needs_clarification: q.success ? q.data.question : ASK_AGAIN };
  }
  if (use.name !== "propose_rule") return { needs_clarification: ASK_AGAIN };

  const parsed = Proposal.safeParse(use.input);
  if (!parsed.success) {
    const noBudget = parsed.error.issues.some(i => i.message === "Set a total or a period budget");
    return { needs_clarification: noBudget ? NEEDS_BUDGET : "წესის ნაწილი ვერ გავარჩიე. დააზუსტეთ თანხები და კატეგორიები." };
  }
  const rule = buildRule(parsed.data, now, funding);
  return { rule, summary: summarize(rule), rule_hash: hashOf(rule) };
}
