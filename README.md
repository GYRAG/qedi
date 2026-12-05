# Qedi

**Controlled payments for AI shopping agents in Georgia**

A customer gives an assistant permission to buy groceries for up to **100 GEL per order, including delivery**. The assistant finds a 96 GEL basket. Delivery brings the total to 104 GEL. Can it find an acceptable free delivery slot? If it cannot, who gets to approve the extra 4 GEL?

Qedi gives the customer control over that decision. The agent can search and change its plan. A separate service checks the exact basket before any payment request reaches the provider. The customer can approve one exception or revoke the agent’s permission.

**Project stage:** Hackathon build. The bank core, the TBC adapter and its simulator, the shopping agent, three shops and the customer app run locally. Everything pays on the simulator. TBC sandbox access, passkeys, Solana seals and disputes are still to come: see [Real vs mock](#real-vs-mock).

[Detailed design](./PLAN.md) · [UI design guide and offline kit](./docs/design-system/README.md) · [Team plan in Georgian](./TEAM_PLAN.md)

## Run it

You need Node 22 or later.

```bash
npm install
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

**Customer app modes.** The app runs on demo data in the browser by default. To use the bank and the agent, copy `.env.example` to `.env` and set `VITE_QEDI_API=live`.

**The model.** The shopping agent and the rule converter call Claude. Put `ANTHROPIC_API_KEY` in `.env`. AGENTS.md also allows `ant auth login`, but both parts currently refuse to start a call without the key in the environment. Without it the agent answers with an error, and everything else still runs.

**Simulator switches.** These are for the demo's failure scenes. None of them exist at TBC.

```bash
curl -X POST localhost:4300/admin/next -H 'content-type: application/json' -d '{"outcome":"drop"}'
```

- `drop` makes TBC charge and lose the response, so the payment shows as unknown.
- Other outcomes: `ok`, `decline`, `timeout`, `error_500` and `duplicate_callback`. The full list is in [mock-tbc.ts](./services/bank/src/rails/mock-tbc.ts).

**Checks.**

| Command | What it runs |
| --- | --- |
| `npm run check` | Typecheck and tests in every workspace |
| `npm run redteam` | The attack suite against the real bank on the simulator, with the scorecard |
| `npm run eval` | The rule-converter test set |
| `npm run e2e -w services/agent` | The agent's end-to-end acceptance tests |

## From shopping request to payment

The model reads the customer’s Georgian request and uses the Model Context Protocol (MCP) to get a merchant quote. The quote includes the items, quantities, merchant, delivery fee, currency and expiry. The bank core checks this quote against the customer’s rule.

```mermaid
flowchart TD
    Rule["Customer confirms a spending rule"] --> Agent["Shopping agent requests a signed basket"]
    Agent --> Check{"Bank core checks the basket"}
    Check -->|Within rule| Reserve["Reserve budget and record attempt"]
    Check -->|Exception allowed| Ask{"Customer approves this basket?"}
    Check -->|Invalid or revoked| Stop["Stop before payment"]
    Ask -->|Yes| Recheck{"Basket, key and budget still valid?"}
    Ask -->|No| Stop
    Recheck -->|Yes| Reserve
    Recheck -->|No| Stop
    Reserve --> Adapter["Payment adapter sends the request"]
    Adapter --> Verify["Check status with the provider"]
    Verify -->|Captured| Receipt["Issue signed payment receipt"]
    Verify -->|Held| Hold["Show funds on hold"]
    Verify -->|Unknown| Pending["Keep reservation and reconcile"]
    Verify -->|Declined| Release["Show decline and release reservation"]
```

Approval for 104 GEL applies to that basket alone. The next order still has a 100 GEL limit. A callback tells Qedi when to check a payment. Qedi matches the provider’s result to its saved attempt, amount and currency before showing the outcome.

## Who builds what

| Owner | Responsibility | Handoff |
| --- | --- | --- |
| **Gari** | Technical lead. Owns the bank core, agent keys, consent, budget reservations and signed receipts, plus end-to-end tests, Solana Devnet receipt verification and the reproducible demo. | Sends Aleksandre an authorized attempt with a stable ID. Issues a receipt after checking the verified result. Gives the team test results, a receipt verifier and the Explorer link for a confirmed Devnet record. |
| **Toka** | Builds the shopping agent and supermarket MCP service. Handles stock changes, delivery options and signed quotes. | Gives Gari a verifiable basket and Tamar the agent’s explanation for its choice. |
| **Tamar** | Builds the Georgian customer interface for rules, one-time approvals, revocation and transaction history. | Shows the exact basket and total to the customer. Sends the decision for Gari to verify. |
| **Aleksandre** | Owns the TBC API adapter, provider simulator, callbacks, status reconciliation and refunds. | Returns the provider reference, verified amount, currency and outcome to Gari. Labels each run with its environment. |

## Refunds and receipt verification

Refund authority comes from the merchant. A customer’s permission to **spend** does not grant permission to **return** the merchant’s money. A complaint identifies the original payment and the affected items. The core checks the merchant’s policy and the amount still eligible for return.

```mermaid
flowchart TD
    Claim["Complaint about a captured payment"] --> Prior{"Same claim already refunded?"}
    Prior -->|Yes| Existing["Show the existing refund"]
    Prior -->|No| Evidence{"Evidence and merchant authority sufficient?"}
    Evidence -->|No| Review["Send evidence for human review"]
    Evidence -->|Yes| Request["Reserve refundable amount and request refund"]
    Request --> Result{"Provider confirms the result?"}
    Result -->|Yes| Record["Record returned amount and show receipt"]
    Result -->|Uncertain| Wait["Check the original request before retrying"]
```

**Solana’s role.** Gari publishes a fingerprint of the signed receipt, or a batch of receipts, on Devnet. During a dispute, the agent can ask whether a presented receipt matches that record. Changing an item while keeping its price changes the fingerprint. Physical delivery still requires delivery evidence. Personal details and basket contents stay off-chain.

## What the demo must prove

| Scenario | Observable result |
| --- | --- |
| Free delivery is available | The agent switches to a suitable slot and brings the total back to 96 GEL. Its tool calls show how it found the option. |
| Only paid delivery is available | The app asks about the exact 104 GEL basket. Declining results in zero payment-provider calls. |
| Two 70 GEL orders compete for 100 GEL | Only one reservation succeeds. At most one payment request reaches the adapter. |
| The provider response is lost | Qedi shows a pending result and checks the existing attempt before allowing another charge. |
| The same refund is requested twice | The second request shows the original refund. The additional amount returned is zero. |
| A receipt is edited after sealing | The original receipt verifies against the Devnet record. The edited copy fails verification. |

For each demonstration, identify the environment on screen: **local simulator**, **provider sandbox** or **Solana Devnet**. A TBC sandbox payment counts as verified once the team can show the provider’s status for that attempt.

## Real vs mock

Every mock is marked in the code as `// MOCK: <what's fake>. Real: <what it would be>.` Run `git grep -n "MOCK:"` to list them. The customer app and the console label every payment with the rail that ran it: "TBC" or "simulator".

**Real in the demo**

- **Claude:** the shopping agent and the rule converter, given credentials.
- **MCP servers:** the bank layer's server for agents and the three shops' servers.
- **Payment checks and money handling:**
  - budgets and the atomic reservation, one SQLite `BEGIN IMMEDIATE` transaction per payment;
  - idempotency, the payment state machine and Ed25519-signed carts, requests and receipts;
  - the audit log.
- **TBC adapter:** a real HTTP client for TBC Checkout, including callback checks and reconciliation against TBC's record.
- **Red-team suite:** it attacks the same bank code the demo runs.

**Mocked**

| Part | In the demo | Real counterpart | Marked in |
| --- | --- | --- | --- |
| TBC Checkout | A local simulator on :4300 that holds no credentials and moves no money. On `main` the bank still pays through the in-process `mockRail`. Payments through the simulator come with [#19](https://github.com/GYRAG/qedi/pull/19). | TBC Checkout, sandbox first (`TBC_MODE=sandbox`) | `services/bank/src/rails/tbc-simulator.ts`, `mock-tbc.ts`, `ports.ts` |
| Saved card | One fake card the simulator knows | The `recId` TBC returns after the customer saves a card on TBC's page | `tbc-simulator.ts`, `services/bank/src/ai/rule-draft.ts` |
| Shops and catalogs | Three fictional Georgian shops from one codebase | Merchants' own MCP servers | `services/shops/src/` |
| Delivery | Demo buttons on each shop send delivery events | The courier's status feed | `services/shops/src/shop.ts` |
| Passkeys | The bank doesn't verify assertions yet, and the customer app falls back to a confirm button while the bank has no WebAuthn routes ([#23](https://github.com/GYRAG/qedi/pull/23), open) | WebAuthn verified against the grant the customer saw ([#11](https://github.com/GYRAG/qedi/issues/11)) | `services/bank/src/bank.ts` |
| Customer login | One demo customer, `cus_demo`, with no login screen | The bank's own sign-in, or TBC ID (stretch) | — |
| Customer app in mock mode | `VITE_QEDI_API=mock` runs the bank and the agent in browser memory: rule drafts, a keyword dispute agent, the receipt check | The bank layer and the agent, with `VITE_QEDI_API=live` | `apps/web/src/api/mock.ts` |
| Smoke-test setup | Fixture customer, card and key | Real card linking and the customer's consent | `integration/smoke/` |
| Solana seals | Not built yet. Only the devnet keypair exists. | Receipts sealed on devnet once a minute | — |
| Disputes | Not built in the bank yet. The customer app's mock shows the flow. | The dispute agent recommends, and an analyst confirms | — |
| Money | Simulator and sandbox only | — | — |

## Demo vs production

| Area | Demo | Production |
| --- | --- | --- |
| Payments | TBC simulator, later the TBC sandbox. The platform is the merchant of record. | TBC Checkout in production. The platform pays out shops, or split payments are used. |
| Customer | One customer, no login, one rule, one key and one card | Bank sign-in, several rules, agents and cards per customer, with limits across keys |
| Confirmations | Confirm button, or a passkey the bank doesn't verify yet | Passkeys verified per grant, on single-use challenges |
| Keys | Dev keypairs in `.keys/` | Keys in an HSM or KMS, with rotation for shops and the bank |
| Database | SQLite, one writer | Postgres with row-level locks per key |
| Shops | Three fictional shops. The bank can flag a shop, and the shop-data filter ([#14](https://github.com/GYRAG/qedi/pull/14)) will. | Merchant onboarding, verified shop keys, continuous filtering |
| Unknown payments | Settled by TBC's callback ([#19](https://github.com/GYRAG/qedi/pull/19)), or by an analyst in the console | The same, plus scheduled reconciliation and on-call alerts |
| Receipts | Signed by the bank. Sealing on Solana devnet is planned. | Sealed on a production chain, or on the bank's own audited ledger |
| Security evidence | About 19 scripted attacks (`npm run redteam`). This is evidence for the demo, not a production security claim. | External review, penetration tests, and monitoring of real traffic |

**Trade-offs** (PLAN.md §18)

| Choice | Why | Cost |
| --- | --- | --- |
| The agent connects only to the bank layer | One integration per agent, and the filter sees all shop data | An extra hop, and the bank layer is on the critical path |
| A pre-authorised hold, captured on delivery | A refund before delivery is a simple cancel | Holds lapse after 30 days |
| Unknown outcomes wait for reconciliation | No risk of a second charge | Sometimes a person has to settle one |
| AI interprets, code enforces | Money decisions are predictable and testable | Rules must be explicit |
| SQLite, one writer | Race-safe budgets with no extra locking code | Needs Postgres with row locks at real volume |
| Fail safe on an outage | Nothing is paid without the checks | No payments while the bank layer is down |

