# Account demo verification — 5 December 2026

Source baseline: main `bd727c2c9dfd5c8c310778eaffceb493db922bdf`. Isolated working branch: `codex/account-payments`. No team checkout or pre-existing service was changed. Latest main was still the baseline when rechecked; Gari's separate #19 was at `a6822816042f92d19a80cc43dae09ef425911218`.

## Checks actually run locally

| Command/check | Observed result |
| --- | --- |
| `npm run check` | 108 passed: shared 7, agent 11, bank 60, shops 9, web 21; workspace typechecks passed |
| `npm run build -w apps/web` | Passed |
| `npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts` | 10 passed; separate retained card/MCP/offline flows |
| `npm run demo:check` | Two bank payment requests: 10400 declined, new cart 9600 settled. One provider request/debit. Balance 40400. Exact payment/cart receipt and signature valid; 10400-tampered receipt fails |
| `npm run demo:check -- --no-alternative` | Rule allows Shop A only. One declined bank request; provider requests 0, debits 0, balance 50000; Georgian explanation says no eligible alternative |
| `npm run demo:check -- --drop` | Agent sees unknown, reads status and resolves the same payment. Provider requests 1, debits 1, balance 40400; no second charge |
| `npm run demo:check -- --confirm` | Pending bank confirmation initially reserves 9600 with no debit; separate confirmation settles once |
| Bank regression: response lost plus retry/reopen | Persisted unknown, 9600 still counted against budget, remaining 400; dispatches 1/debits 1 before verified status recovery |
| Bank regression: exact 10400 rejection point | Provider dispatches 0, test balance 50000 |
| Bank regression: revoked permission/new signed payment | KEY_REVOKED, no additional dispatch |
| Bank regression: foreign status/cart tamper/delivery/shop/category/expiry/concurrency | Refused mismatches; no unsafe release or double budget use |
| Chat retry/restart regression | Cached result replay without model/MCP rerun; conflicting reuse rejected; interrupted job remains unresolved after reopen |

Each account smoke run chose new loopback ports and fresh provider/bank SQLite files. Reports are written to the printed OS-temporary `account-smoke.json`; they contain public events/payment records, no keys or authorization headers. The normal startup imports the actual bank and agent entry points and selects AccountRail; tests do not inject it into startup.

## Browser observations

Used normal `npm run dev -- --isolated`, then clicked the actual customer UI. Initial account linking showed 500 GEL and no spending permission. Separately granted agent_demo a one-day, food/Shop A+B, 100 GEL total/per-order permission.

The weekly basket produced the visible 104 GEL decline, another product search, a new 96 GEL Shop B cart with free delivery, and a settled account payment. UI counters showed 1 simulator request and 1 debit; balance 404 GEL, remaining permission 4 GEL. The browser's WebCrypto Ed25519 verification and server verification both passed for the same receipt. Repeating the task left the payment id, counters and balance unchanged. Revocation disabled new task submission; the direct-bank regression independently proved a new signed request is rejected.

A second explicitly granted permission tested the confirmation branch: pending text `ელოდება ბანკში დადასტურებას`, no additional debit and unchanged 404 GEL balance. Only the separate simulated-bank confirmation changed it to settled and balance 308 GEL. Those cumulative two-run counts must not be represented as the single-purchase scenario.

The first browser purchase id was `pay_339e8ae9-bdc2-4442-ab2d-8958dfb512f0`, receipt `rcpt_b108a705-2267-48ac-862a-e95b28910fdc`. The confirmation example used `pay_6fdf0be3-91b2-47d5-a99f-a7c9bc746a36`. These are disposable local test identifiers, not TBC references.

## Limits of this evidence

- Default model: scripted fixture. No live Anthropic request was run for this change.
- Accounts, customer identity/confirmation, stores, balances and payment provider are local simulation. No TBC sandbox or production request was run.
- `settled` is a confirmed simulator debit. This path executes no card hold or capture.
- Receipt verification uses shared Node Ed25519 and browser WebCrypto with the bank public key served locally. It does not prove physical delivery, independently pinned production bank identity, Solana sealing or Rust execution.
- Customer sessions/CSRF separate the browser demo from agent tools; they do not implement real bank sign-in or production passkeys. Production authentication, AIS/PIS onboarding and consent/mandate semantics remain prerequisites.
- Tests are local results, not GitHub CI. Shared contract changes require affected-owner approval. #19's card-startup changes need explicit reconciliation with this new account route before merging both.
