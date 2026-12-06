# Qedi

**Agent keys for Georgian banks.** The bank turns a customer's card into a key with a budget and rules built in. An AI agent pays with the key and never sees the card. The bank checks every payment, asks the customer about anything unusual, and keeps a signed record that is sealed on Solana devnet.

**Project stage:** Hackathon build (GAIA National AI Hackathon 2026, Dec 5–6). The bank layer, the TBC adapter and its simulator, the shopping agent, three shops, the customer app and the bank console run locally. Passkeys, Solana seals, disputes and the task cap work in the bank. Everything pays on the simulator; TBC's test access depends on the mentor. See [Real vs mock](#real-vs-mock).

[Detailed design](./PLAN.md) · [Team rules and who owns what](./AGENTS.md#2-who-owns-what) · [UI design guide and offline kit](./docs/design-system/README.md) · [Team plan in Georgian](./TEAM_PLAN.md)

**Integrated MVP:** saved card → spending rule → shopping agent → hold → simulated delivery/capture or cancellation. Account payments (#21/#22) remain parked. The weekly catalog is 104.00 GEL at A and 93.20 GEL at B including delivery; 96 GEL/free delivery remains an unconfirmed proposal. The optional Qedi Tech storefront rehearsal uses 39 GEL earphones plus 10 GEL courier delivery. See the [current MVP startup and component map](./docs/MVP.md) and [historical integration evidence](./docs/integration/README.md).

## Run it

You need Node 22 or later.

For a clean Windows rehearsal with free ports and no API key:

```powershell
npm ci
npm run keys
npm run demo -- --fixture --demo-confirmation
```

Open the printed `urls.web`. This imports the normal bank, shop and agent entry points; it does not inject a different Rail. `TbcRail` reaches the HTTP simulator. The launcher refuses an existing database, so repeat from a fresh clone. The rule and shopping scripts are explicitly labeled fixtures. For a live Claude journey use `npm run demo -- --demo-confirmation --env-file C:\private\.env` instead; only `ANTHROPIC_API_KEY` is read into server memory (existing environment wins). Missing credentials stop startup clearly. Payments remain simulated. This explicit local launcher disables sealing: Ed25519 receipt verification is exercised separately from the pending Solana seal. No Devnet, Rust service, real authenticator or TBC sandbox is claimed by the button-confirmation rehearsal.

The usual fixed-port developer startup is also supported:

```bash
npm ci
npm run keys
npm run dev
```

- `npm run keys` writes throwaway dev keypairs to `.keys/`: the bank, the three shops, the demo agent and a Solana devnet sealer. They are never committed.
- `npm run dev` starts the customer app, the bank layer, the TBC simulator, the shops and the demo agent:

| What | Where |
| --- | --- |
| Customer app | http://localhost:5173 |
| Bank console | http://localhost:5173/console |
| Bank layer (HTTP API, agent MCP) | http://localhost:4000 |
| Shops A, B, C (MCP) | :4101, :4102, :4103 |
| Demo agent | :4200 |
| TBC simulator | :4300 |

**Customer app modes.** The default talks to the bank and agent. `VITE_QEDI_API=mock` explicitly opts into the old in-browser UI preview. It is not end-to-end payment evidence. For fixed-port offline development set `AGENT_MODE=fixture`, `QEDI_DEMO_CONFIRMATION=1` and `TBC_MODE=mock` in local `.env`.

**The model.** The shopping agent and the rule converter call Claude. Put `ANTHROPIC_API_KEY` in `.env`. AGENTS.md also allows `ant auth login`, but both parts currently refuse to start a call without the key in the environment. Without it the agent answers with an error, and everything else still runs.

**Solana seals.** The bank seals new receipts on devnet every 30 seconds once the sealer key has SOL. `npm run address -w services/seal` prints the sealer's address and asks the devnet faucet for 1 SOL. Without SOL, receipts stay unsealed and the receipt check says so.

**Simulator switches.** These are for the demo's failure scenes. None of them exist at TBC.

```bash
curl -X POST localhost:4300/admin/next -H 'content-type: application/json' -d '{"outcome":"drop_no_callback"}'
```

- `drop` makes TBC charge and lose the response. The payment shows as unknown until TBC's callback settles it.
- `drop_no_callback` loses the callback too, so the payment stays unknown until an analyst reconciles it in the console with TBC's payment id.
- Other outcomes: `ok`, `decline`, `timeout`, `error_500` and `duplicate_callback`. The full list is in [mock-tbc.ts](./services/bank/src/rails/mock-tbc.ts).

**Shop-data filter.** `QEDI_SHOP_FILTER` in `.env`: `on` (the default: code rules, then Claude), `rules` (code rules only) or `off` (for the demo's filter-off scene).

**Shop demo buttons.** `POST :4101/admin/orders/<pay_id>/deliver`, `/fail` or `/wrong-item` makes shop A send a signed delivery event (shops B and C on :4102 and :4103). Delivered captures the hold.

**Checks.**

| Command | What it runs |
| --- | --- |
| `npm run check` | Typecheck and tests in every workspace |
| `npm run redteam` | The attack suite against the real bank on the simulator, with the scorecard |
| `npm run eval` | The rule-converter test set |
| `npm run e2e -w services/agent` | The agent's end-to-end acceptance tests |

## The demo

This follows the demo script in [PLAN.md §21](./PLAN.md#21-demo-script). Every TBC call on screen is labelled "TBC" or "simulator".

| Step | What the audience sees | Where it stands |
| --- | --- | --- |
| 1. Card and rule | The customer writes a rule in Georgian. Code writes the summary from the rule, so the customer reads exactly what gets enforced. They confirm the rule and the agent with a passkey, and the key is issued. | Real, except the card: the simulator's one saved card stands in for TBC's save-card page. |
| 2. Purchase | "Buy groceries for the week, up to 60₾", with a task cap. The agent compares the three shops and builds a shop-signed cart. The console shows the decision with its reasons, the hold and the remaining budget. | Real on the simulator. The bank enforces the task cap; the chat screen's cap control is in progress. |
| 3. Attack | A listing tries to trick the agent into a disallowed purchase. The payment checks block it with the filter off. With the filter on, the shop is flagged and drops out of the agent's search. | Real. `QEDI_SHOP_FILTER=off` switches the filter off for the first half. |
| 4. Failures | Two 70₾ payments with 100₾ left: one is declined. The same order sent again: no second charge. The simulator loses TBC's response: the payment shows "unknown", the budget stays reserved, nothing is resent, and an analyst reconciles it. | Real on the simulator. |
| 5. Over the limit, then revoke | A 140₾ cart: the customer approves that exact cart with a passkey. The key is revoked, and the next payment is declined at once. | Real. |
| 6. Complaint | "Never delivered": the bank recommends a shop refund, an analyst confirms, the TBC hold is cancelled and the budget comes back. A case with missing evidence goes to a person. | A fixed table in code recommends. The Claude dispute agent that gathers evidence is still to come. |
| 7. Scorecard and seal | Attack results for the agent alone, for Qedi with the filter off and with it on. A receipt is checked against its Solana record on Explorer. | Real. The scorecard's filter-on column runs the filter's code rules only, so it needs no credentials. |

If time is short, steps 1–4 come first.

## From shopping request to payment

The agent reads the customer's Georgian request and uses the Model Context Protocol (MCP) to search the shops through the bank. The shop signs the cart: items, quantities, prices, fees, currency, delivery address and expiry. The bank checks that exact cart against the customer's rule.

```mermaid
flowchart TD
    Rule["Customer confirms a spending rule"] --> Agent["Shopping agent requests a signed cart"]
    Agent --> Check{"Bank checks the cart"}
    Check -->|Within rule| Reserve["Reserve budget and record attempt"]
    Check -->|Exception allowed| Ask{"Customer approves this cart?"}
    Check -->|Invalid or revoked| Stop["Stop before payment"]
    Ask -->|Yes| Recheck{"Cart, key and budget still valid?"}
    Ask -->|No| Stop
    Recheck -->|Yes| Reserve
    Recheck -->|No| Stop
    Reserve --> Adapter["Payment adapter sends the request"]
    Adapter --> Verify["Check status with the provider"]
    Verify -->|Held| Hold["Show funds on hold, capture on delivery"]
    Verify -->|Unknown| Pending["Keep reservation and reconcile"]
    Verify -->|Declined| Release["Show decline and release reservation"]
```

An approval covers one exact cart: the 140₾ cart in step 5, and nothing else. The next order is checked against the rule again. A callback from TBC only tells the bank to look: the bank fetches TBC's record and matches the amount, currency and its own payment id before it changes the payment's state.

## Who builds what

Owners, folders and the rules for changing shared contracts are in [AGENTS.md §2](./AGENTS.md#2-who-owns-what).

## Disputes and receipt seals

A complaint names a payment. The bank gathers the signed rule, the shop-signed cart, the receipts, the shop's delivery events and the Solana seal. A fixed table in code recommends who pays ([PLAN.md §13](./PLAN.md#13-disputes)), and an analyst confirms in the console before any money moves.

| Situation | Recommended outcome |
| --- | --- |
| Within the rule (or approved), delivered | The customer's purchase |
| Outside the rule and not approved | Qedi refunds: our checks should have blocked it |
| Not delivered, or the wrong item | The shop refunds: the hold is cancelled, or the capture refunded |
| Missing or contradictory evidence, or a record that doesn't match its seal | A person decides |

**Solana's role.** The bank publishes a fingerprint of each batch of signed receipts on devnet. Anyone can check a receipt against that record: change an item, even for one at the same price, and the check fails. No money moves on-chain, and personal details and cart contents stay off it.

## Real vs mock

Every mock is marked in the code as `// MOCK: <what's fake>. Real: <what it would be>.` Run `git grep -n "MOCK:"` to list them. The customer app and the console label every payment with the rail that ran it: "TBC" or "simulator".

**Real in the demo**

- **Claude:** the shopping agent and the rule converter, given credentials.
- **MCP servers:** the bank layer's server for agents and the three shops' servers.
- **Payment checks and money handling:**
  - budgets and the atomic reservation, one SQLite `BEGIN IMMEDIATE` transaction per payment;
  - the task cap the customer sets for one task ([#33](https://github.com/GYRAG/qedi/pull/33));
  - idempotency, the payment state machine and Ed25519-signed carts, requests and receipts;
  - the audit log.
- **Passkeys:** WebAuthn, verified for every rule and over-limit approval on a single-use challenge bound to what the customer saw ([#30](https://github.com/GYRAG/qedi/pull/30)).
- **Solana seals:** receipts sealed on devnet in batches, checked against the chain ([#34](https://github.com/GYRAG/qedi/pull/34)).
- **Shop-data filter:** code rules, then Claude for what they miss, on every product search. A shop whose listing steers the agent is flagged: it drops out of search and payments until an analyst clears it ([#46](https://github.com/GYRAG/qedi/pull/46)).
- **Disputes:** a fixed table in code recommends who pays, and an analyst confirms before any refund runs ([#35](https://github.com/GYRAG/qedi/pull/35)).
- **TBC adapter:** a real HTTP client for TBC Checkout, including callback checks and reconciliation against TBC's record.
- **Red-team suite:** it attacks the same bank code the demo runs.

**Mocked**

| Part | In the demo | Real counterpart | Marked in |
| --- | --- | --- | --- |
| TBC Checkout | A local simulator on :4300 that holds no credentials and moves no money. The bank pays through it with `TBC_MODE=mock`. Tests without the simulator use an in-process rail. | TBC Checkout, sandbox first (`TBC_MODE=sandbox`) | `services/bank/src/rails/tbc-simulator.ts`, `mock-tbc.ts`, `services/bank/src/ports.ts` |
| Saved card | One fake card the simulator knows. Saving a card on TBC's page isn't built, so outside mock mode the bank refuses a rule. | The `recId` TBC returns after the customer saves a card on TBC's page | `tbc-simulator.ts`, `services/bank/src/index.ts`, `services/bank/src/ai/rule-draft.ts` |
| Shops and catalogs | Three fictional Georgian shops from one codebase | Merchants' own MCP servers | `services/shops/src/` |
| Delivery | Demo buttons on each shop send delivery events | The courier's status feed | `services/shops/src/shop.ts` |
| Passkey enrolment | The demo customer has no sign-in, so the first passkey registered is trusted. Until one is registered, rules and approvals go through without one. | The customer registers a passkey on joining, so one is always required | `services/bank/src/passkeys.ts` |
| Customer login | One demo customer, `cus_demo`, with no login screen | The bank's own sign-in, or TBC ID (stretch) | — |
| Customer app in mock mode | `VITE_QEDI_API=mock` runs the bank and the agent in browser memory: rule drafts, a keyword dispute agent, the receipt check | The bank layer and the agent, with `VITE_QEDI_API=live` | `apps/web/src/api/mock.ts` |
| Smoke-test setup | Fixture customer, card and key | Real card linking and the customer's consent | `integration/smoke/` |
| Dispute agent | The fixed table recommends and writes a short reason. No model reads the case yet. | Claude (effort high) gathers the evidence and writes the reasoning; the table still decides the outcome | `services/bank/src/disputes.ts` |
| Solana in tests | A chain in memory | Solana devnet | `services/bank/src/test-helpers.ts` |
| Money | Simulator and sandbox only | — | — |

## Demo vs production

| Area | Demo | Production |
| --- | --- | --- |
| Payments | TBC simulator, later the TBC sandbox. The platform is the merchant of record. | TBC Checkout in production. The platform pays out shops, or split payments are used. |
| Customer | One customer, no login, one rule, one key and one card | Bank sign-in, several rules, agents and cards per customer, with limits across keys |
| Confirmations | Passkeys verified per grant, on single-use challenges. Before the customer registers one, a confirm button. | A passkey from sign-up, required for every grant |
| Keys | Dev keypairs in `.keys/` | Keys in an HSM or KMS, with rotation for shops and the bank |
| Database | SQLite, one writer | Postgres with row-level locks per key |
| Shops | Three fictional shops. A flagged shop drops out of search and payments; an analyst can clear the flag. | Merchant onboarding, verified shop keys, continuous filtering |
| Unknown payments | Settled by TBC's callback, or by an analyst in the console with TBC's payment id | The same, plus scheduled reconciliation and on-call alerts |
| Receipts | Signed by the bank and sealed on Solana devnet every 30 seconds | Sealed on a production chain, or on the bank's own audited ledger |
| Disputes | The table recommends, an analyst confirms, and refunds are for the whole payment | Partial refunds, scheme rules agreed with banks and shops, consumer law first |
| Security evidence | 23 scripted cases (`npm run redteam`), with the filter off and on. This is evidence for the demo, not a production security claim. | External review, penetration tests, and monitoring of real traffic |

**Trade-offs** (PLAN.md §18)

| Choice | Why | Cost |
| --- | --- | --- |
| The agent connects only to the bank layer | One integration per agent, and the filter sees all shop data | An extra hop, and the bank layer is on the critical path |
| A pre-authorised hold, captured on delivery | A refund before delivery is a simple cancel | Holds lapse after 30 days |
| Unknown outcomes wait for reconciliation | No risk of a second charge | Sometimes a person has to settle one |
| AI interprets, code enforces | Money decisions are predictable and testable | Rules must be explicit |
| SQLite, one writer | Race-safe budgets with no extra locking code | Needs Postgres with row locks at real volume |
| Fail safe on an outage | Nothing is paid without the checks | No payments while the bank layer is down |

