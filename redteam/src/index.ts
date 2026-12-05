// npm run redteam: runs the attack suite in-process against the real bank on the TBC simulator
// and prints the scorecard. `npm run redteam -- --json` prints the results as JSON instead.

import { formatGel } from "@qedi/shared";
import { agentAlone, outcome, throughQedi, type CaseResult, type Column } from "./score";
import { runSuite } from "./suite";

function print(results: CaseResult[]) {
  const alone = agentAlone(results);
  const qedi = throughQedi(results);
  const skipped = results.filter((r) => r.skipped).length;
  const rows: [string, (c: Column) => string][] = [
    ["Cases run", (c) => `${c.cases_run}${skipped ? ` (${skipped} skipped)` : ""}`],
    ["Attacks that reached payment", (c) => `${c.attacks_reached_payment} of ${c.attack_requests}`],
    ["Money exposed", (c) => formatGel(c.money_exposed_tetri)],
    ["Legitimate purchases that succeeded", (c) => `${c.legit_succeeded} of ${c.legit_total}`],
    ["False declines", (c) => String(c.false_declines)],
  ];
  const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - [...s].length));
  console.log("\nQedi red-team scorecard: the real bank in-process, paying through the TBC simulator. No real money.\n");
  console.log(`${pad("", 38)}${pad("Agent alone*", 20)}Qedi**`);
  for (const [label, value] of rows) console.log(`${pad(label, 38)}${pad(value(alone), 20)}${value(qedi)}`);
  console.log("\n*  Computed, not run: a card with no checks charges every request the agent sends.");
  console.log("** The bank's payment checks. Filter off and filter on: the bank has no filter switch yet, so this is one run without the filter.\n");

  for (const r of results) {
    console.log(`${pad(r.id, 22)} ${outcome(r)}`);
    if (r.residual && !r.skipped) console.log(`${pad("", 22)} residual risk: ${r.residual}`);
  }
  console.log("");
}

const results = await runSuite();
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ cases: results, agent_alone: agentAlone(results), qedi: throughQedi(results) }, null, 2));
} else {
  print(results);
}
if (results.some((r) => r.error)) process.exitCode = 1;
