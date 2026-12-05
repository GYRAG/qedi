# Web / payment-engine integration

From the repository root in PowerShell: `./run-web.ps1`, then open http://localhost:5173.
Node >=22.18, npm and Rust are required. The script installs locked npm packages if absent and
builds Rust. First setup may download packages/crates. No bank or model key is needed in default mode.
For live Claude: set `ANTHROPIC_API_KEY` in the root `.env` (beside `run-web.ps1`) or in the server
PowerShell environment, keep `TBC_MODE=mock`, then run `./run-web.ps1 -Live`. Existing environment
values take precedence. Open http://localhost:5173 and check the Claude API label. Restart after
changing `.env`; do not expose the key through any `VITE_*` variable. Missing keys stop startup
before installation/build/API calls. The root `.env` is gitignored.
The key is never sent to the browser. Live has no fixture fallback.

## Sources
- Gari's design: https://github.com/GYRAG/qedi/pull/2, unchanged docs/design-system assets.
- Customer implementation: https://github.com/GYRAG/qedi/pull/4, tamar/web-app at
  3a905a49d8ccfc51d131619dc58d154c00c70b6e. Original screens remain available at /?design=1.
- Live backend: local claude/live-agent-backend commit 31a838ab07fc4e252f5b1f023c8bd815de1604f3.
  This branch includes that history; no backend remote PR was visible when integration began.
- Current main is merged, retaining its bank and service scaffold. No shared contracts changed.

## Repeat both demos
Default mode is explicitly MOCK-scripted-model. It accepts only the displayed Georgian basket,
not arbitrary requests. The live mode accepts a free Georgian task.
1. Leave the free-delivery checkbox checked; send the task. The fixture model calls the real local
   MCP bank, receives a 104 GEL refusal (0 holds), searches again, creates a NEW 96 GEL cart,
   and requests payment. The actual engine sends 1 hold and 1 capture to the simulator.
   The UI reads the stored result and displays the Rust-verified captured receipt.
2. Click the explicit new-test-task button, uncheck free delivery, send. The bank refuses 104 GEL,
   there is no eligible alternative, and provider hold/capture stay 0/0. No success or receipt.
3. Pending submissions disable the form. On connection errors use the existing-request button;
   it keeps the same request ID. Refresh preserves the request in sessionStorage.

Live models choose their own tools: a request explicitly mentioning 100 GEL may cause them to
choose the cheap shop directly or skip payment rather than first ask the bank. To encourage the
refusal/re-plan scenario use the same-day-preferred request in integration/live/README.md.
No UI hardcodes a bank refusal. Inspect the actual declined/events/bank_calls fields.

## Boundary and limitations
POST /agent/chat (Vite -> :4200/chat) accepts {request_id, message, alternative} and returns a task.
GET /agent/tasks/:id polls that task; result is the unchanged {request,response} from runLiveTask.
GET /agent/config provides the model mode and configured demo per-order limit.
The HTTP layer uses Fastify and only binds to loopback; foreign origins/hosts are rejected.
The alternative switch changes only the labelled fixture shop environment, never the bank limit.

A request is saved under integration/web/.tasks BEFORE dispatch. Same id/body replays its result;
conflicting body returns 409. An accepted but unfinished task after restart becomes unknown and is
NEVER executed again. These local records have no secret keys and are gitignored. Do not delete them
to retry an uncertain task. One server process owns this local directory; this is not a distributed
idempotency store. Completed tasks can be inspected after restart, but the fixture bank DB itself is
in-memory: unresolved payments require manual investigation, not another charge.

Each explicit new test task gets fresh fixture authority, ephemeral identities, shops and simulator.
Fulfilment is mocked (immediate capture). Receipt signing, Rust verification, local Merkle checks and
payment-engine transitions execute real code; there is no real TBC money or Solana settlement/seal.
Original design-preview rules/approvals/history remain explicitly browser mocks, separate from the
engine screen. They do not grant authority to this fixture bank. No production authorization claim.

## Checks
npm run check
npm run check:web-engine
npm run build

The HTTP tests exercise refusal/replanning, capture/receipt bindings, replay across restart,
conflicting reuse, unknown-after-crash, foreign-origin rejection and fixed-fixture input validation.
