# Qedi

Qedi lets a customer give a shopping agent a spending rule in Georgian. The agent can buy groceries using a revocable key without seeing the customer's card. The bank checks the signed cart, including delivery fees, and reserves the budget before it sends a payment request.

It is for a Georgian bank's cardholders who hand routine shopping, such as groceries and pharmacy orders, to an AI agent. Agents can find and compare products but stop at payment, and giving one a card number gives it unlimited authority. In Qedi the bank enforces the limits, not the agent: the agent never sees the card, and the customer can revoke its key at any time. Rules are written in Georgian, amounts are in GEL and tetri, the shop catalogs are Georgian, and payments go through a local bank's card checkout rather than a global provider such as Stripe.

Built for the GAIA National AI Hackathon 2026. [Run the demo](#setup-and-run) · [How AI is used](#how-ai-is-used) · [Standards](#standards) · [System design](#system-design-and-source-map) · [Error scenarios](#error-scenarios) · [Real vs mock](#real-vs-mock)

## Setup and run

Use Git, Node.js 22 and npm. From PowerShell, start the self-contained weekly shopping demo in a fresh checkout. This path uses a scripted agent and a local payment simulator. It needs no API key or bank account.

```powershell
git clone https://github.com/GYRAG/qedi.git qedi-demo
cd qedi-demo
npm.cmd ci
npm.cmd run keys
npm.cmd run demo -- --fixture --demo-confirmation
```

On macOS or Linux, use `npm` in place of `npm.cmd`. Key generation creates local development keys in `.keys/`. The launcher chooses free ports. Open the printed `urls.web` for the customer app or append `/console` for the bank console.

1. Click **დემო მომხმარებლით შესვლა** to sign in as the demo customer, then **ანგარიშის მიბმა** to link the simulator card. Choose **ახალი წესი** and paste the exact fixture rule `სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Click **წესის მომზადება** and review the 500 GEL total budget and 100 GEL per-order limit. Click **დაადასტურე წვდომის გასაღებით**. This mode doesn't check passkeys, so the app explains that and shows a labelled **დადასტურება** button: click it.
2. In **აგენტი**, send `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` Shop A („ბაზარი“) costs 104.00 GEL delivered. Shop B („ფოთოლი“) costs 93.20 GEL. The scripted agent selects B and the bank places a hold for 93.20 GEL.
3. Open the payment and click **მიწოდების სიმულაცია და ჩამოჭრა** to simulate delivery. The payment moves from held to captured. Click **შემოწმება** to verify the signed receipt. The rule has 406.80 GEL left.

Stop the launcher with Ctrl+C. It refuses an existing `data/qedi.db`, so use a fresh checkout for a second rehearsal. For a live-model run, follow the same setup in a fresh checkout and replace the last command with `npm.cmd run demo -- --demo-confirmation --env-file C:\private\.env`. Supply your own file containing `ANTHROPIC_API_KEY`, or set that variable in the server environment and omit `--env-file`. Live calls use Anthropic credits. Both runs use simulated payments. [Detailed walkthrough and verification commands](./docs/MVP.md)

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
