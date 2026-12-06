# Qedi

Qedi lets a customer give a shopping agent a spending rule in Georgian. The agent can buy groceries using a revocable key without seeing the customer's card. The bank checks the signed cart, including delivery fees, and reserves the budget before it sends a payment request.

It is for a Georgian bank's cardholders who hand routine shopping, such as groceries and pharmacy orders, to an AI agent. Agents can find and compare products but stop at payment, and giving one a card number gives it unlimited authority. In Qedi the bank enforces the limits, not the agent: the agent never sees the card, and the customer can revoke its key at any time. Rules are written in Georgian, amounts are in GEL and tetri, the shop catalogs are Georgian, and payments use an adapter built for TBC Checkout.

Built for the GAIA National AI Hackathon 2026. [Run the demo](#setup-and-run) · [How AI is used](#how-ai-is-used) · [Standards](#standards) · [System design](#system-design-and-source-map) · [Error scenarios](#error-scenarios) · [Real vs mock](#real-vs-mock)

**Try it with live Claude:** `ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.` The agent compares signed offers. In the demo catalog, two one-litre bottles from „ფოთოლი“ cost 8.20 GEL plus 5 GEL delivery. The 13.20 GEL hold becomes a captured payment when the operator simulates delivery.

## TBC Checkout and the payment simulator

Qedi is registered in the TBC Developers portal. We verified that the app shows **TBC E-Commerce — Enabled**. We have requested an isolated Checkout sandbox and test merchant access. A payment against TBC itself is still unverified. [TBC Checkout integration guide](https://developers.tbcbank.ge/docs/checkout-overview)

In the recording demo, the shopping agent calls Qedi's bank over MCP. The bank checks the signed cart, reserves the budget in SQLite and calls the Checkout adapter. With `TBC_MODE=mock`, the adapter sends HTTP requests to the local payment simulator. The simulator uses a fictitious card and funds. The bank signs the resulting receipt.

| What the customer does | What the simulator receives |
| --- | --- |
| Orders two bottles of milk for 13.20 GEL including delivery | One hold. The order shows **თანხა დაბლოკილია**. |
| Simulates delivery, verifies the receipt and repeats the same task | One capture. The order shows **გადახდილია**. Repeating the task keeps the original payment, with one hold and one capture in total. |
| Submits a 104 GEL cart under a 100 GEL hard limit | Zero holds. The bank declines the cart before dispatch. |

After `npm ci`, run `npx tsx --test integration/smoke/mcp.test.mts` to check the payment boundary independently of the shopping model. The suite uses a 96 GEL purchase and also checks a lost response, retry and database reopen. [Simulator test](./integration/smoke/mcp.test.mts)

## Setup and run

Use Git, Node 22 and npm. From a fresh checkout, run `npm.cmd ci` and `npm.cmd run keys` once. Then start **one** of these modes from the repository root (on macOS or Linux, use `npm`).

| Mode | PowerShell command | Suggested chat request | Expected delivered price |
| --- | --- | --- | --- |
| Offline rehearsal, no credentials | `npm.cmd run demo -- --fixture --demo-confirmation` | `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` | 93.20 GEL weekly basket |
| Live Claude recording | `npm.cmd run demo -- --demo-confirmation` | `ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.` | 13.20 GEL for two bottles from „ფოთოლი“ at the demo catalog price |

Live mode requires `ANTHROPIC_API_KEY` in the server environment. If the key is in a private local `.env`, append `--env-file .env` to the live command. The offline fixture scripts the rule and shopping calls. Both modes use the bank, shop signatures, MCP and HTTP payment simulator.

1. Open the printed **urls.web**. Select **დემოში შესვლა**, then **ანგარიშის მიბმა** to link the simulator card.
2. Choose **წესის შექმნა** and select `სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Review the bank's summary, confirm with the demo button, then select **მზადაა** when the agent receives the key.
3. Open **აგენტი**, select the suggested request for your mode and send it. Open **შეკვეთის ნახვა** to check the goods, delivery fee and held amount. Click **მიწოდების სიმულაცია და ჩამოჭრა**, then **შემოწმება** to verify the captured receipt. Repeating the same task in chat reuses the payment.

The launcher uses free ports and refuses an existing demo database. Use a fresh checkout for each new rehearsal.

### GAIA submission

The [organizer's brief and submission form](https://www.aiassociation.ge/ai-hackathon) request a public GitHub repository and a two-minute video. The hosted demo link is optional. This repository provides the local customer website. Video is the next submission step.

| Repository requirement | Where to check it |
|---|---|
| Setup and Georgian customer journey | Commands and request above |
| Technologies, model, protocols and design | [AI roles](#how-ai-is-used), [component map and diagram](#system-design-and-source-map), [trade-offs and scaling](./PLAN.md#18-trade-offs-and-scaling) |
| Working and simulated components | [Real vs mock](#real-vs-mock), [card simulator and provider limits](./services/bank/src/rails/README.md) |
| Who it's for and the Georgian context | [The introduction](#qedi) |
| Agentic commerce standard (AP2, UCP) | [Standards](#standards) |
| Verification and failure recovery | [Error scenarios](#error-scenarios), [audit log and agent firewall](#error-scenarios), [repeatable checks and receipt verification](./integration/smoke/README.md) |

## How AI is used

Live mode uses **Anthropic Claude Opus 5.5** (`claude-opus-5-5`) through the Anthropic TypeScript SDK. For example, a customer can ask for groceries under 100 GEL including delivery. The model can compare shop offers and request a signed cart. The bank independently recomputes the total and checks the customer's spending authority.

| Task | What the model does | What code or a person decides |
| --- | --- | --- |
| Draft a spending rule | Extracts budgets, categories and limits from Georgian text or asks for clarification. | Code validates the rule and generates the summary the customer confirms. |
| Shop | Calls tools to search catalogs, compare offers and request payment for a selected cart. | The bank checks signatures, rules and available budget. An eligible exception requires the customer's approval for that cart. |
| Screen shop listings | Reviews untrusted merchant text after the code-based filter and can flag a suspicious listing. | The bank excludes flagged shops from search and payment until an analyst clears the flag. |
| Explain a dispute | Reads case evidence through read-only tools and cites records in its explanation. | A decision table recommends an outcome. An analyst confirms before a refund runs. |

The fixture run scripts the rule and shopping steps, screens listings with code rules and uses the dispute table's explanation. For an example of a live call, the team recorded a purchase of two litres of milk for 13.20 GEL including delivery, followed by a simulated capture. [Live rehearsal evidence](./docs/integration/live-evidence.json)

## Standards

Qedi imitates **AP2** for spending authority and **UCP** for checkout. It borrows their roles, not their schemas, and claims no conformance.

| Role | In Qedi | Signed by |
| --- | --- | --- |
| AP2 intent mandate | The customer's spending rule and the agent it is for | The customer, with a passkey (the labelled demo button in the fixture run) |
| AP2 cart mandate | The cart (`Signed<Cart>`): items, categories, prices, fees, total, delivery address and expiry | The shop, with Ed25519 |
| AP2 payment mandate | The payment request for that cart (`Signed<PaymentRequest>`) | The agent, with its registered Ed25519 key |
| One-cart approval | A cart over the limit, approved for that cart only | The customer, with a passkey |
| Receipt (our addition) | A new receipt for every change of payment state | The bank, with Ed25519 |

Each shop is a UCP-style merchant: it exposes `search_products`, `get_product`, `create_checkout`, `place_order` and `get_order` over MCP, and only the bank calls them.

**Why these two.** AP2's mandates answer who allowed a payment, and UCP-style tools give the agent one way to buy from any shop. The reference integrations of AP2, UCP and ACP come from global card networks and payment providers, while Georgian shops and banks use local rails. In Qedi the mandates end at the bank, which charges through an adapter for TBC Checkout's saved-card payments (a simulator in this demo).

## System design and source map

| Component | Technology and responsibility | Source |
| --- | --- | --- |
| Customer app and bank console | React and Vite. The browser uses HTTP for actions and server-sent events for updates. | [Web app](./apps/web/) |
| Shopping agent and three shops | Node.js 22, TypeScript and Fastify. The agent calls the bank over Model Context Protocol (MCP) using Streamable HTTP. The bank calls the shops over MCP for catalog and checkout tools. | [Agent](./services/agent/) · [Shops](./services/shops/) |
| Bank and payment adapter | Fastify API, Zod schemas and SQLite via `better-sqlite3`. The bank checks authority and reserves integer tetri atomically. The adapter sends the hold over HTTP after the transaction. | [Bank](./services/bank/) · [AI prompts and adapters](./services/bank/src/ai/) · [Payment rail](./services/bank/src/rails/README.md) |
| Signatures and consent | Shared types, canonical JSON, SHA-256 hashes and Ed25519 signatures bind carts, requests and receipts. WebAuthn binds a registered passkey to a rule or a one-cart approval. | [Shared contracts](./packages/shared/) · [Passkeys](./services/bank/src/passkeys.ts) |
| Receipt sealing | The sealer batches receipt hashes into a Merkle root for optional publication on Solana devnet with `@solana/web3.js`. | [Seal service](./services/seal/) |

```mermaid
flowchart LR
    UI["Customer app"] -->|Rule or approval| Bank["Bank and SQLite ledger"]
    UI -->|Shopping request| Agent["Shopping agent"]
    Agent -->|MCP| Bank
    Bank <-->|MCP quotes and signed carts| Shops["Three shops"]
    Bank -->|Authorized hold| Rail["TBC adapter and HTTP simulator"]
    Shops -->|Signed delivery event| Bank
    Bank -->|Receipt hashes| Seal["Optional devnet seal"]
```

[Payment flow and design trade-offs](./PLAN.md) · [Team and ownership](./AGENTS.md#2-who-owns-what)

## Error scenarios

| Scenario | What happens |
| --- | --- |
| TBC declines the hold | Nothing is charged, and the reserved budget comes back. |
| TBC's answer is lost (a timeout, a server error or a crash) | The payment is `unknown`. Its budget stays reserved and nothing is retried. The bank settles it from TBC's record when the callback comes, or an analyst reconciles it in the console. |
| TBC's callback arrives twice | The bank acts only on TBC's own record of the payment, after checking its amount, currency and payment id. The repeat changes nothing. |
| The same request is sent again | It gets its first decision back, and nothing is charged twice. The same idempotency key with a different cart is refused. |
| Two payments race for the last of the budget | One reserves, and the other is declined over budget. |
| A cart is over the limit | If the rule says to ask, the customer approves that one cart with a passkey. Otherwise the bank declines it. |
| A listing tries to instruct the agent (prompt injection) | The shop-data filter flags the shop. It drops out of search and payment until an analyst clears the flag. |
| The key is revoked before the payment is sent | Nothing reaches TBC, and the reservation is released. |
| A cart is changed after the shop signed it | The bank declines it with `BAD_CART_SIGNATURE`. |

**Audit log.** Every decision writes an audit event with its reason codes, and the bank console shows them live.

**Agent firewall.** The bank's payment checks, plus the shop-data filter on untrusted shop text. `npm run redteam` runs 23 scripted cases against the real bank and prints a scorecard with the filter off and on. Attacks that reached payment: 22 of 22 for an agent holding a bare card (computed), 2 with the filter off, 1 with it on, and no legitimate purchase declined. The one left is listed as a residual risk: a shop that signs a false category, which the bank can't see.

## Real vs mock

| Area | What runs in the credential-free demo | External integration or limit |
| --- | --- | --- |
| Agent and model | Scripted rule and shopping replies exercise the actual bank and shop MCP tools. | Live mode sends requests to Claude. |
| Payments | The bank runs its authorization, SQLite reservation, idempotency, state transitions and receipt signing. Its TBC adapter calls a local HTTP simulator. | The card and funds are fictitious. TBC sandbox access and hosted card registration still need provider verification. |
| Shops and delivery | Three merchant servers sign carts for fictional catalogs. A demo button emits a signed delivery event. | A merchant and courier would supply inventory and delivery evidence in production. |
| Consent and identity | One demo customer signs in with a labelled demo button and links a simulator card. The explicit demo-button flow works before passkey enrolment; passkey sign-in is off in that mode. | A registered passkey can sign the customer in and requires a WebAuthn assertion for a new rule or an approval. Production would also need bank sign-in and verified enrolment. |
| Receipts | The bank signs receipts with Ed25519. The verification screen checks the signature and its binding to the payment. | Sealing is disabled in the fixture and demo-button modes. Normal development startup can publish to devnet with a funded sealer key. |
| Disputes | A fixed decision table recommends who pays. An analyst reviews the recommendation before any refund. | Live mode adds Claude's evidence explanation. The table also supplies the explanation if the model fails. |

The separate `VITE_QEDI_API=mock` setting runs a browser-only UI preview. The rehearsal above uses the web app's live API client against the local services. [Simulator behavior and sandbox limits](./services/bank/src/rails/README.md) · [UI design guide](./docs/design-system/README.md)

## Demo vs production

| Area | Hackathon implementation | Production requirement |
| --- | --- | --- |
| Customer authority | One demo customer and linked card, with one active spending rule and key. | Authenticated bank customers, verified card linking and limits across multiple keys. |
| Settlement | A local simulator records holds, captures, releases and refunds. | Provider approval, merchant settlement arrangements and operational reconciliation. |
| Storage and keys | A local SQLite ledger and throwaway keys in the checkout. | Managed signing keys, rotation, backup, recovery and concurrency controls for the deployment. |
| Operations | Analysts can reconcile uncertain payments and review dispute outcomes in the console. | Scheduled reconciliation, monitoring, access controls and an agreed dispute process. |

See the [design trade-offs](./PLAN.md#18-trade-offs-and-scaling) and [provider integration limits](./services/bank/src/rails/README.md#known-limits).

## Development and verification

After installing dependencies and generating keys, `npm run dev` starts the customer app at `http://localhost:5173` and the console at `http://localhost:5173/console`. It starts the bank on 4000, shops on 4101–4103, agent on 4200 and TBC simulator on 4300. Use the [environment template](./.env.example) for fixed-port development. For a credential-free run set `AGENT_MODE=fixture`, `TBC_MODE=mock` and `QEDI_DEMO_CONFIRMATION=1` in a local `.env`.

| Command | What it checks |
| --- | --- |
| `npm run check` | Workspace TypeScript checks and tests |
| `npm run build -w apps/web` | Production build of the customer app and console |
| `npm run e2e -w services/agent` | Shopping agent acceptance tests |
| `npm run redteam` | Scripted security scenarios against the bank and simulator |
| `npm run eval` | Rule-converter evaluation using live Claude credentials |

For a repeatable HTTP walkthrough, start the fixture demo in a fresh checkout. Before using the browser, run `npm exec -- tsx integration/smoke/customer-probe.mts` in a second terminal in that checkout. The probe checks the over-limit decline, a purchase and capture, replay, cancellation, callback recovery and revocation. [Integration evidence and screenshots](./docs/integration/README.md)
