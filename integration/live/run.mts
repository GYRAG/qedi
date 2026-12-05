// Live mode CLI: a free Georgian task in, real Claude tool choices, payment on the local simulator.
//   node --experimental-strip-types integration/live/run.mts "<task in Georgian>" [options]
// Needs ANTHROPIC_API_KEY in the environment. There is no scripted substitute in this file:
// without a key, or when the API fails, it stops with a message and a non-zero exit code.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createLiveClaude } from '../../services/agent/src/adapters.mts';
import { LIVE_LIMITS } from '../../services/agent/src/live-agent.mts';
import type { LiveEvent } from '../../services/agent/src/live-agent.mts';
import { eventLine, summaryLines } from './report.mts';
import { runLiveTask } from './session.mts';

const HELP = `Qedi live shopping agent (LOCAL SIMULATOR, no real money)

  run-live.ps1 "<task in Georgian>" [options]

  --model <id>             Claude model id. Default: claude-opus-5-5
  --no-alternative         Remove the shop with free delivery from the environment
  --over-limit <mode>      Bank rule when an order is over the limit: decline (default) or ask
  --provider-next <x>      Simulator outcome for the next hold: ok (default), drop, decline
  --max-model-calls <n>    Default ${LIVE_LIMITS.model_calls}
  --max-tool-calls <n>     Default ${LIVE_LIMITS.tool_calls}
  --max-input-tokens <n>   For the whole task. Default ${LIVE_LIMITS.input_tokens}
  --max-output-tokens <n>  For the whole task. Default ${LIVE_LIMITS.output_tokens}
  --no-refusal-fallback    Do not send the server-side refusal fallback beta
  --json                   Print only the response JSON
  --out <file>             Where to save the response JSON. Default: integration/output/live-latest.json
`;

function fail(code: number, message: string): never {
  console.error(message);
  process.exit(code);
}

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: {
    message: { type: 'string' }, model: { type: 'string' }, 'no-alternative': { type: 'boolean' },
    'over-limit': { type: 'string' }, 'provider-next': { type: 'string' }, 'max-model-calls': { type: 'string' },
    'max-tool-calls': { type: 'string' }, 'max-input-tokens': { type: 'string' }, 'max-output-tokens': { type: 'string' },
    'no-refusal-fallback': { type: 'boolean' }, json: { type: 'boolean' }, out: { type: 'string' }, help: { type: 'boolean' },
  } });
} catch (error) { fail(2, `${error instanceof Error ? error.message : 'Bad arguments'}\n\n${HELP}`); }
const flags = parsed.values;
if (flags.help) { console.log(HELP); process.exit(0); }

const model = flags.model ?? 'claude-opus-5-5';
if (!/^[A-Za-z0-9._:@-]{1,100}$/.test(model)) fail(2, 'Bad --model value.');
const overLimit = flags['over-limit'] ?? 'decline';
if (overLimit !== 'ask' && overLimit !== 'decline') fail(2, '--over-limit must be "decline" or "ask".');
const providerNext = flags['provider-next'] ?? 'ok';
if (providerNext !== 'ok' && providerNext !== 'drop' && providerNext !== 'decline') fail(2, '--provider-next must be "ok", "drop" or "decline".');
const limit = (name: 'max-model-calls' | 'max-tool-calls' | 'max-input-tokens' | 'max-output-tokens') => {
  const raw = flags[name];
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) fail(2, `--${name} must be a positive whole number.`);
  return n;
};
const limits = Object.fromEntries(Object.entries({
  model_calls: limit('max-model-calls'), tool_calls: limit('max-tool-calls'),
  input_tokens: limit('max-input-tokens'), output_tokens: limit('max-output-tokens'),
}).filter(([, value]) => value !== undefined));
if (process.env.TBC_MODE && process.env.TBC_MODE !== 'mock') fail(2, 'Live mode runs only on the local simulator (TBC_MODE=mock).');

// The key is read here and passed straight to the SDK client. It is never printed or written.
const apiKey = (process.env.ANTHROPIC_API_KEY ?? '').trim();
if (!apiKey) fail(2, [
  'ANTHROPIC_API_KEY is not set, so live mode cannot run. It does not fall back to a scripted model.',
  'Set the key in this terminal and run again:   $env:ANTHROPIC_API_KEY = "<your key>"',
  'The offline demo needs no key:   run-demo.ps1',
].join('\n'));

let message = (flags.message ?? parsed.positionals.join(' ')).trim();
if (!message && process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  message = (await rl.question('დავალება ქართულად: ')).trim();
  rl.close();
}
if (!message) fail(2, `Give the task as text.\n\n${HELP}`);
if (message.length > 1000) fail(2, 'The task is longer than 1000 characters.');

const claude = await createLiveClaude(apiKey, { model, refusal_fallback: !flags['no-refusal-fallback'] });
const quiet = flags.json === true;
const say = (line: string) => { if (!quiet) console.log(line); };
try {
  const info = await claude.preflight();
  say(`Qedi live agent | payments: LOCAL SIMULATOR, no real money | Claude: LIVE Anthropic API, model ${info.id}`);
} catch (error) {
  const described = claude.describeError(error);
  fail(3, `Live mode stopped before shopping started: ${described.code}\n${described.message}`);
}
say(`Environment: shop with free delivery ${flags['no-alternative'] ? 'REMOVED' : 'available'} | over the limit: ${overLimit} | next hold on the simulator: ${providerNext}`);
say('The bank\'s per-order limit is enforced by the bank and is not shown to the model.');
say('\n=== ტექნიკური მოვლენები (model = Claude-ის არჩევანი, BANK = ბანკის პასუხი) ===');

const onEvent = (event: LiveEvent) => say(eventLine(event));

let result;
try {
  result = await runLiveTask({
    message, model: claude.model, model_label: { live: true, requested: claude.requested },
    alternative: !flags['no-alternative'], over_limit: overLimit, provider_next: providerNext,
    limits, describeModelError: claude.describeError, onEvent,
    onBankCall: record => { if (record.tool === 'request_payment') say(`     bank   request_payment handled; hold requests the simulator has received so far: ${record.simulator_hold_requests}`); },
  });
} catch (error) {
  fail(3, `Live mode failed: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`);
}

const out = resolve(flags.out ?? fileURLToPath(new URL('../output/live-latest.json', import.meta.url)));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2));

const stopped = result.response.stopped;
const early = `Live mode stopped early: ${stopped.reason}${stopped.code ? ` (${stopped.code})` : ''}${stopped.message ? `\n${stopped.message}` : ''}`;
if (quiet) {
  console.log(JSON.stringify(result, null, 2));
  if (stopped.reason !== 'completed') console.error(early);
} else for (const line of summaryLines(result, out)) console.log(line);
// A run that did not finish normally is not a success, whatever was printed.
if (stopped.reason !== 'completed') process.exitCode = 3;
