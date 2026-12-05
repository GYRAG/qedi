// npm run eval [-- <case-id> ...]
// Runs the rule-converter test set against the real model (claude-opus-5-5, effort medium) and prints a scorecard.
// Needs ANTHROPIC_API_KEY in the root .env. Each case is one API call.
import { claudeRuleModel, draftRule, type CallModel } from "../../services/bank/src/ai/rule-draft";
import { RULE_CASES } from "./rule-cases";
import { score } from "./score";

const only = process.argv.slice(2);
const cases = only.length ? RULE_CASES.filter(c => only.includes(c.id)) : RULE_CASES;
if (only.length && cases.length !== only.length) {
  console.error(`Unknown case id. Known: ${RULE_CASES.map(c => c.id).join(", ")}`);
  process.exit(2);
}

let model: CallModel;
try {
  model = claudeRuleModel();
} catch (e) {
  console.error(`evals: ${e instanceof Error ? e.message : e}. Set ANTHROPIC_API_KEY in the root .env to run the eval.`);
  process.exit(2);
}

const CONCURRENCY = 4;
const results = new Map<string, { pass: boolean; problems: string[] }>();
let next = 0;
async function worker() {
  while (next < cases.length) {
    const c = cases[next++];
    try {
      results.set(c.id, score(c, await draftRule(c.text, model)));
    } catch (e) {
      results.set(c.id, { pass: false, problems: [`error: ${e instanceof Error ? e.message : String(e)}`] });
    }
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, cases.length) }, worker));

for (const c of cases) {
  const r = results.get(c.id)!;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${c.id.padEnd(22)} ${c.checks}`);
  for (const p of r.problems) console.log(`        ${p}`);
}
const passed = cases.filter(c => results.get(c.id)!.pass).length;
console.log(`\nrule converter: ${passed}/${cases.length} passed (${Math.round((100 * passed) / cases.length)}%)`);
process.exitCode = passed === cases.length ? 0 : 1;
