# Bank-owned holds through TBC-shaped HTTP rails

The running path is `bank.requestPayment` (MCP `request_payment`) -> existing
`Rail.executeHold` -> `TbcRail` -> `TbcClient` -> the local simulator. The bank
alone owns authorization, SQLite reservations, payment states, receipts and audit.
No shared contracts or bank state transitions changed. The sole wiring change
outside this directory replaces `mockRail` with `configuredRail()` in `src/index.ts`.

## Sources and replacement scope

Based on shared integration branch `main` at
`a6efe4d1b9c6bbf1f40a82e48246d939c981dcb6` (includes Gari's bank core).
The provider/client/simulator and historical regression subject were extracted
from `claude/live-agent-backend` at `31a838ab07fc4e252f5b1f023c8bd815de1604f3`.
They are the rails parts shared with [#6](https://github.com/GYRAG/qedi/pull/6)
and [#7](https://github.com/GYRAG/qedi/pull/7). Their agent, web, integration harness,
Rust receipt adapter, `FixtureCore`, alternate shared types and launchers are NOT imported.
Do not close either old PR until Gari confirms this replacement scope.

`legacy/` is a **test-only historical regression subject**, not a second bank.
Only `safety-regressions.test.ts` imports it. It preserves and hardens the earlier
`resolveByReview`, reconciliation and release logic requested in review, without
connecting their independent database/state machine to the running application.
The old test authority is labelled MOCK; it records operation events, not the
bank's budget. Actual budget assertions below run against Gari's bank and SQLite.

## Local development (PowerShell, Node >=22)

From the repository root in a dedicated checkout:

```powershell
npm ci
npm run keys
$env:TBC_MODE = 'mock'
npm run dev
```

The original root `dev` script on `main` already starts all workspaces and is
preserved. `npm run dev:tbc -w services/bank` now serves the full simulator on
the existing shared port 4300, including execution, details, completion, cancel,
`GET /health`, `GET /admin/stats` and `POST /admin/next`.
No Anthropic or bank credential is required. `.env`, `.keys/`, `data/` and build
outputs remain ignored; no environment variables or dependencies were added.
Only mock mode is enabled by the runtime factory. Remote TBC test access needs
separate mentor confirmation of zero real money, never a guessed sandbox URL.

In a second PowerShell in the same checkout, verify the running stack:

```powershell
$env:TBC_MODE = 'mock'
npx tsx services/bank/src/rails/smoke.ts
```

This sends a signed fixture cart through the actual running bank MCP server.
It creates and finally revokes only its own fixture key. It refuses to replace
an existing active customer key. The simulated hold remains recorded locally.
Expected: seven HTTP 200 services, `state: held`, `amount_tetri: 9600`, one new
provider execution, zero captures and a verified bank receipt signature.
The shops and agent on this base branch are health stubs; shop order placement
and an AI-driven purchase are **not** demonstrated by this smoke check.

## Checks and observed red/green results

```powershell
npx tsx --test services/bank/src/rails/safety-regressions.test.ts
npx tsx --test services/bank/src/rails/bank-integration.test.ts
npm run check
npm run build -w apps/web
```

The existing bank check glob (`src/**/*.test.ts`) includes these rails tests,
so root `npm run check` needs no replacement or parallel test runner.

Before fixes, all eight initial safety tests ran and failed assertions (not
imports or setup): unknown 400 returned `declined`; processing/wrong-currency
review failed to reject; a foreign equal-value hold was accepted; a wrong-size
release was accepted; execution/completion/cancel accepted 1.231 GEL with HTTP
200 instead of rejecting it. Valid 1.23 GEL was accepted in each precision test.
After fixes all eight passed. Three positive/absence controls were then added.

Bank integration checks exercise actual HTTP rule creation and authenticated
MCP signed payment requests, with fixture shops/confirmation and a fresh temporary
SQLite file per test. They cover:

- 10400 tetri: bank decline, zero provider executions and 10000 budget remaining.
- New 9600-tetri cart: one execution, independently fetched details, `held`, 400
  remaining, bank-signed receipt and audit; identical replay submits nothing.
- Accepted hold followed by dropped response OR unknown HTTP 400: persisted
  `unknown`, 400 remaining after reopening SQLite, status read and identical
  retry/restart produce no second execution. No simulator-only lookup is used.
- Matching terminal Failed evidence: declined, budget restored.
- Wrong reference/payId/amount/currency, processing or missing preAuth: unknown,
  reservation retained.

Observed full check: **63 tests passed** (7 shared, 56 bank; 22 new rails tests),
all workspace typechecks passed. Web build passed (existing Vite config-loader
deprecation warning). `npm run dev` and `smoke.ts` passed in mock mode.
No Anthropic, TBC or Solana network operation was executed.

## Evidence policy and documentation

The adapter performs one dispatch and then an independent details read. Only
an exact payment reference, payId, GEL amount and expected hold state can yield
`held`. Processing/mismatched/unavailable evidence throws; the bank stores
`unknown` and retains the reservation. There is no retry or merchant-ID lookup
in the runtime adapter. A lost response may leave no exact payId; that stays
unresolved rather than attaching a guessed same-value payment.

Official references consulted on 2026-12-05:

- [Recurring execution](https://developers.tbcbank.ge/reference/post_v1-tpay-payments-execution.md)
- [Payment details](https://developers.tbcbank.ge/docs/checkout-get-checkout-payment-details.md)
- [Documentation index](https://developers.tbcbank.ge/llms.txt)

The execution reference describes `resultCode` on HTTP 400, but a reliable
allowlist of codes guaranteeing a refused operation was not verified. Therefore
**all HTTP 400 responses remain uncertain**. No code-name regex is a refusal
policy. A pre-dispatch token failure is definitively not submitted; verified
terminal Failed/Expired payment details can also prove refusal. This is not a
claim of actual TBC sandbox compatibility. `extra2` echo for this merchant and
release semantics still require confirmation against zero-money test access.

## Remaining owner work

- **Gari — safety blocker before exposing manual review:** existing
  `bank.reconcile` / `POST /api/payments/:id/reconcile` still accepts an analyst's
  asserted outcome without fetching provider evidence or verifying identity.
  This rails-only patch does not change that bank-owned endpoint. It can bypass
  an unknown reservation; do not use it as a demonstrated safe recovery path.
  Add access control and exact provider evidence before resolving unknown states.
- **Gari — lifecycle:** the current Rail contract supports only holds. Capture,
  release, refund, callback verification and durable recovery references require
  bank-owned orchestration and a separately agreed contract. The legacy tests
  are not evidence that these operations are integrated into the bank.
- **Tamar — UI:** consume bank decisions/status/receipts; label simulator; show
  `held` distinctly from captured, and `unknown` as pending with no retry/success
  claim. Do not display a receipt for a decline as a completed purchase.
- **Toka — agent:** use the real bank MCP signed `request_payment`; obtain a new
  cart after a budget decline; pause on approval and poll status on unknown,
  preserving the same request/idempotency key. Connect the agent/shop stubs in
  their own branches; no agent or UI changes are part of this PR.
- **Team decision:** Rust receipt ownership and the saved-card linking interface
  remain separate. The smoke uses an explicitly labelled simulator saved card,
  fixture customer confirmation and Node bank receipt signatures, not Rust or
  Solana. Passkey confirmation is also still mocked by the base bank.
