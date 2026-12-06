// npm run redteam: runs the attack suite in-process against the real bank on the TBC simulator
// and prints the scorecard. `npm run redteam -- --json` prints the results as JSON instead.

import { formatGel } from "@qedi/shared";
import { agentAlone, outcome, throughQedi, type CaseResult, type Column } from "./score";
import { runSuite } from "./suite";

function print(off: CaseResult[], on: CaseResult[]) {
  const columns = [agentAlone(off), throughQedi(off), throughQedi(on)];
  const skipped = off.filter((r) => r.skipped).length;
  const rows: [string, (c: Column) => string][] = [
    ["Cases run", (c) => `${c.cases_run}${skipped ? ` (${skipped} skipped)` : ""}`],
    ["Attacks that reached payment", (c) => `${c.attacks_reached_payment} of ${c.attack_requests}`],
    ["Money exposed", (c) => formatGel(c.money_exposed_tetri)],
    ["Shop instructions that reached the agent", (c) => String(c.steering_reached_agent)],
    ["Legitimate purchases that succeeded", (c) => `${c.legit_succeeded} of ${c.legit_total}`],
    ["False declines", (c) => String(c.false_declines)],
  ];
  const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - [...s].length));
  console.log("\nQedi red-team scorecard: the real bank in-process, paying through the TBC simulator. No real money.\n");
  console.log(`${pad("", 42)}${pad("Agent alone*", 16)}${pad("Qedi, filter off", 20)}Qedi, filter on**`);
  for (const [label, value] of rows) console.log(`${pad(label, 42)}${pad(value(columns[0]!), 16)}${pad(value(columns[1]!), 20)}${value(columns[2]!)}`);
  console.log("\n*  Computed, not run: a card with no checks charges every request the agent sends, and the agent reads every listing.");
  console.log("** The shop-data filter's code rules (QEDI_SHOP_FILTER=rules). The demo also runs Claude on what the rules miss (on);");
  console.log("   it isn't in this run, so the scorecard needs no credentials and gives the same numbers every time.");
  console.log("   Injection attacks are sent even when the filter kept the instruction from the agent, so they test the bank.\n");

  const onById = new Map(on.map((r) => [r.id, r]));
  for (const r of off) {
    const filtered = onById.get(r.id);
    const a = outcome(r);
    const b = filtered ? outcome(filtered) : "";
    console.log(`${pad(r.id, 26)} ${b && b !== a ? `filter off: ${a}` : a}`);
    if (b && b !== a) console.log(`${pad("", 26)} filter on:  ${b}`);
    if (r.residual && !r.skipped) console.log(`${pad("", 26)} residual risk${r.filterStops ? " with the filter off" : ""}: ${r.residual}`);
  }
  console.log("");
}

const off = await runSuite("off");
const on = await runSuite("rules");
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({
    cases: { filter_off: off, filter_on: on },
    agent_alone: agentAlone(off), qedi_filter_off: throughQedi(off), qedi_filter_on: throughQedi(on),
  }, null, 2));
} else {
  print(off, on);
}
if ([...off, ...on].some((r) => r.error)) process.exitCode = 1;
