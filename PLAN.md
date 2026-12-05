# Qedi: account-funded agent payments

Updated 5 December 2026. This is the current product direction. The [previous card-based plan](docs/legacy-card-plan.md) is retained as historical design, not as a prerequisite for this flow.

## Customer journey

1. **Connect a bank account.** Real implementation redirects to the bank for account-access consent. The current demo explicitly links a simulated account with a 500 GEL test balance. Linking creates no spending rule or agent key.
2. **Grant agent permission.** Show the agent identity, allowed categories and shops, expiry, total budget and per-order maximum including delivery. The customer separately confirms these terms. The bank issues one scoped, revocable key. A local customer-session/CSRF fixture replaces production customer authentication in this demo; it is not a passkey or TBC consent.
3. **Give a Georgian shopping task.** The agent searches through the bank MCP, receives shop-signed carts and signs payment requests with its own Ed25519 key. Bank passwords, OTPs and account-access tokens never enter model context or agent tools. The new path uses no PAN, CVV, saved card or recId.
4. **Check and reserve.** Reuse Gari's bank checks: current key and rule, signatures, cart expiry, quantities, prices, currency, delivery address, shop/category constraints, exact final amount and remaining budget. Reserve in `BEGIN IMMEDIATE`; persist `submitting` before the provider call. AI interprets shopping intent; deterministic bank code decides money.
5. **Confirm bank outcome.** `AccountRail` sends only the authorized account, merchant, amount, currency, payment id and cart hash. A bank-confirmation requirement becomes `awaiting_bank_confirmation`; it keeps the reservation and does not imply a purchase. An independently checked provider result becomes `settled` or `declined`. An uncertain result stays `unknown` and never triggers another submission.
6. **Show balance and receipt.** Use actual provider test balance and persisted bank state. Verify the immutable bank Ed25519 receipt against payment id, amount, cart hash and state. The browser also verifies the signature using WebCrypto. No Solana submission is claimed.
7. **Revoke.** Stop new requests immediately and release unsent reservations. Revocation is not a reversal of an already submitted/settled transfer. Real bank mandate cancellation is a separate future provider integration.

## Architecture

```mermaid
flowchart LR
  Customer[Customer: link account] --> Consent[Account access consent]
  Customer --> Grant[Separate scoped agent permission]
  Grant --> Agent[Shopping agent]
  Agent -->|MCP + signed exact cart| Bank[Gari's bank: checks + atomic reservation]
  Bank -->|Persist submitting| Rail[AccountRail]
  Rail --> Sim[Local HTTP account simulator]
  Sim -->|confirmed debit / pending / uncertain| Bank
  Bank --> Receipt[Signed receipt + verified state]
  Receipt --> UI[Customer browser]
```

Normal `npm run dev` selects `AccountRail` and starts its HTTP simulator automatically. `--isolated` changes only ports and storage. No test has to replace the bank's rail. All services bind to loopback. Existing card rail source and tests remain for compatibility, but are not called by this demo.

## Acceptance scenario

The labeled scripted model supports `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` with the existing weekly grocery basket. The customer grants 10,000 tetri total and per order.

- Shop A: goods 9,600 + delivery 800 = 10,400. Bank records decline; provider receives zero payments.
- After decline the agent searches again, obtains a new Shop B cart with the same goods and free delivery, and requests a fresh check.
- Shop B: 9,600 tetri. Exactly one provider request and debit; test balance 50,000 → 40,400. Bank state `settled`; receipt binds the exact saved payment and cart.
- Same browser task id replays the recorded task without model/MCP/provider redispatch. Bank-level idempotency independently prevents a second debit. Conflicting reuse is rejected. A task interrupted before recording its result remains unresolved after restart.
- Revoked permission blocks a fresh payment. Pending and unknown outcomes keep budget reserved; status reads cannot create another charge.
- Bank confirmation simulation first shows `ელოდება ბანკში დადასტურებას`, with no debit. A separate customer action confirms the simulated bank transaction.

## Boundaries and remaining work

| Implemented locally | Not established by this demo |
| --- | --- |
| Real HTTP/MCP transports, SQLite reservations, Ed25519 signatures, immutable receipts, browser verification | Real bank login, account ownership, OAuth/TPP onboarding or production customer sessions |
| Explicit local account/balance/payment simulator | TBC AIS/PIS sandbox success or guaranteed zero-money sandbox access |
| Scripted agent for reproducible weekly-basket scenario; existing live Anthropic loop remains optional | A live model run for this account-payment change |
| Status lookup by exact Qedi operation id in the simulator | A TBC lookup/idempotency guarantee; provider references/status evidence must be specified by TBC |
| Bank-confirmation state and separate test confirmation | That Qedi permission replaces bank SCA, or that arbitrary future purchases are covered by recurring consent |
| Bank signature and cart/payment binding | Solana sealing, Rust verification, physical delivery or account-payment refunds |

Real provider access remains disabled. Ask the TBC mentor the concrete questions in [account payment research](docs/account-payments.md). In particular, recurring account-data consent is not recurring payment consent. TBC documents recurring-payment facilities, but their applicability to variable merchant shopping and delegated agents needs confirmation.

## Integration ownership

Based on merged main `bd727c2c9dfd5c8c310778eaffceb493db922bdf` (includes #12 rails, #13 agent and #4 UI). Work is isolated in `codex/account-payments`; original checkouts are untouched.

Gari's new [#19](https://github.com/GYRAG/qedi/pull/19), head `a6822816042f92d19a80cc43dae09ef425911218`, wires the existing card rail and adds bank routes. This account demo must be coordinated with its startup/API changes; it does not silently replace that branch. Toka's [#15](https://github.com/GYRAG/qedi/pull/15) owns live-agent follow-ups. Tamar owns the UI design; the account screen uses the existing styles and components. No claim that these open PRs are merged.

The funding union, states and provider receipt reference are a separate contract change. Per AGENTS.md, an affected owner must approve that contract before merging; the implementation can be reviewed and tested on its companion branch now.
