import { test } from "node:test";
import assert from "node:assert/strict";
import { hashOf } from "@qedi/shared/node";
import { createBank } from "../bank";
import { makeDeps, T0 } from "../test-helpers";
import { DEMO_FUNDING, draftRule, type CallModel, type ModelReply } from "./rule-draft";

const reply = (r: ModelReply): CallModel => async () => r;
const propose = (input: unknown) => reply({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "propose_rule", input }] });

test("a valid proposal becomes a rule the bank accepts, with the same hash and summary", async () => {
  const r = await draftRule("სურსათსა და აფთიაქზე თვეში 300 ლარი, ერთ შეკვეთაზე 100",
    propose({ categories: ["food", "pharmacy"], period: { kind: "month", budget_tetri: 30000 }, per_order_max_tetri: 10000, over_limit: "ask" }), T0);
  assert.ok("rule" in r);
  assert.equal(r.rule.per_order_max_tetri, 10000);
  assert.equal(r.rule.expires_at, new Date(T0.getTime() + 30 * 864e5).toISOString());
  assert.match(r.summary, /თვეში 300\.00/);

  const k = makeDeps();
  const bank = createBank(k.deps);
  bank.createRule({ rule: r.rule, agent_id: "agent_demo", agent_public_key: k.agentPublicKey });
  const stored = k.deps.db.prepare("SELECT rule_hash, summary FROM rules WHERE id = ?").get(r.rule.id) as { rule_hash: string; summary: string };
  assert.equal(stored.rule_hash, r.rule_hash);
  assert.equal(stored.summary, r.summary);
  assert.equal(hashOf(r.rule), r.rule_hash);
});

test("a per-order limit alone is not a rule: it asks for a total or period budget", async () => {
  const r = await draftRule("ერთ შეკვეთაზე 100 ლარი", propose({ categories: ["food"], per_order_max_tetri: 10000, over_limit: "ask" }));
  assert.ok("needs_clarification" in r);
  assert.match(r.needs_clarification, /სულ ან თვეში/);
});

test("bad or extra fields never become a guessed rule", async () => {
  for (const input of [
    { categories: ["weapons"], total_budget_tetri: 5000, over_limit: "ask" },
    { categories: ["food"], total_budget_tetri: -5, over_limit: "ask" },
    { categories: ["food"], total_budget_tetri: 5000, over_limit: "ask", shops: ["evil_shop"] },
    { categories: ["food"], total_budget_tetri: 50.5, over_limit: "ask" },
  ]) assert.ok("needs_clarification" in await draftRule("x", propose(input)), JSON.stringify(input));
});

test("stop_reason is checked before content: a refusal or plain text yields no rule", async () => {
  const toolInside = [{ type: "tool_use", id: "t", name: "propose_rule", input: { categories: ["food"], total_budget_tetri: 5000, over_limit: "ask" } }];
  assert.ok("needs_clarification" in await draftRule("x", reply({ stop_reason: "refusal", content: toolInside })));
  assert.ok("needs_clarification" in await draftRule("x", reply({ stop_reason: "end_turn", content: [{ type: "text", text: "თვეში 300" }] })));
});

test("only the two known tools are accepted, one at a time", async () => {
  const unknown = reply({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "create_rule_now", input: {} }] });
  assert.ok("needs_clarification" in await draftRule("x", unknown));
  const ok = { categories: ["food"], total_budget_tetri: 5000, over_limit: "ask" };
  const two = reply({ stop_reason: "tool_use", content: [
    { type: "tool_use", id: "a", name: "propose_rule", input: ok }, { type: "tool_use", id: "b", name: "propose_rule", input: ok }] });
  assert.ok("needs_clarification" in await draftRule("x", two));
  const asks = reply({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "ask_clarification", input: { question: "რამდენი ლარი?" } }] });
  assert.deepEqual(await draftRule("x", asks), { needs_clarification: "რამდენი ლარი?" });
});

/** Keywords strict tool schemas don't support (structured outputs). */
const UNSUPPORTED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems"];
const unsupportedKeys = (v: unknown, path = ""): string[] =>
  v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [...(UNSUPPORTED.includes(k) ? [`${path}.${k}`] : []), ...unsupportedKeys(x, `${path}.${k}`)]) : [];

test("strict tool schemas carry no numeric or length constraints; code still rejects bad numbers", async () => {
  let tools: { strict: boolean; input_schema: unknown }[] = [];
  await draftRule("x", async args => { tools = args.tools; return { stop_reason: "end_turn", content: [] }; });
  assert.equal(tools.length, 2);
  for (const t of tools) { assert.equal(t.strict, true); assert.deepEqual(unsupportedKeys(t.input_schema), []); }
  assert.ok("needs_clarification" in await draftRule("x", propose({ categories: ["food"], total_budget_tetri: 5000, expires_in_days: 999, over_limit: "ask" })));
});

test("funding comes from the caller, and the rule hash covers it", async () => {
  const funding = { kind: "tbc_saved_card" as const, rec_id: "rec_stored", masked: "•••• 1234" };
  const r = await draftRule("სურსათზე სულ 50 ლარი", propose({ categories: ["food"], total_budget_tetri: 5000, over_limit: "ask" }), T0, funding);
  assert.ok("rule" in r);
  assert.deepEqual(r.rule.funding, funding);
  assert.equal(r.rule_hash, hashOf(r.rule));
  assert.notEqual(r.rule_hash, hashOf({ ...r.rule, funding: DEMO_FUNDING }));
});
