# Qedi

Qedi lets a customer give a shopping agent a spending rule in Georgian. The agent can buy groceries using a revocable key without seeing the customer's card. The bank checks the signed cart, including delivery fees, and reserves the budget before it sends a payment request.

Built for the GAIA National AI Hackathon 2026. [Run the demo](#setup-and-run) · [How AI is used](#how-ai-is-used) · [System design](#system-design-and-source-map) · [Real vs mock](#real-vs-mock)

**Try it in Georgian:** `ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.` The agent compares signed offers. In the demo catalog, two one-litre bottles from „ფოთოლი“ cost 8.20 GEL plus 5 GEL delivery. The 13.20 GEL hold becomes a captured payment when the operator simulates delivery.

## Setup and run

Use Git, Node 22 and npm. Open PowerShell in a fresh checkout of this revision. For the recording, set the server-side `ANTHROPIC_API_KEY` before starting the launcher:

```powershell
npm.cmd ci
npm.cmd run keys
npm.cmd run demo -- --demo-confirmation
```

For the live shopping agent, set `ANTHROPIC_API_KEY` in the server environment first. Alternatively, put it in an untracked local `.env` and start with `npm.cmd run demo -- --demo-confirmation --env-file .env`. The launcher selects unused loopback ports and starts the website, bank, shops, agent and payment simulator. Open the printed **urls.web**. On macOS or Linux use `npm` instead of `npm.cmd`. Use another fresh checkout for a new rehearsal.

1. Select **დემოში შესვლა**, then **ანგარიშის მიბმა** to link the simulated saved card. Linking alone grants no spending permission.
2. Choose **წესის შექმნა** and use this rule: `სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Read the bank's summary and confirm. The recording launcher enables button approval; passkey support is separately available.
3. Open **აგენტი** and send the milk request above. Open **შეკვეთის ნახვა**. Check the goods, delivery and held amount before pressing **მიწოდების სიმულაცია და ჩამოჭრა**. Open the receipt and verify it. Returning to chat and repeating the same task reuses the payment.
4. For an offline rehearsal use `npm.cmd run demo -- --fixture --demo-confirmation` and send `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` This scripts the agent and rule draft. The bank, shop signatures, MCP and HTTP payment simulator still run.

### GAIA submission

The [organizer's brief and submission form](https://www.aiassociation.ge/ai-hackathon) request a public GitHub repository and a two-minute video. The hosted demo link is optional. This repository provides the local customer website. Video is the next submission step.

| Repository requirement | Where to check it |
|---|---|
| Setup and Georgian customer journey | Commands and request above |
| Technologies, model, protocols and design | [AI roles](#how-ai-is-used), [component map and diagram](#system-design-and-source-map), [trade-offs and scaling](./PLAN.md#18-trade-offs-and-scaling) |
| Working and simulated components | [Real vs mock](#real-vs-mock), [card simulator and provider limits](./services/bank/src/rails/README.md) |
| Verification and failure recovery | [Repeatable checks and receipt verification](./integration/smoke/README.md) |

## How AI is used

Live mode uses **Anthropic Claude Opus 5.5** (`claude-opus-5-5`) through the Anthropic TypeScript SDK. For example, a customer can ask for groceries under 100 GEL including delivery. The model can compare shop offers and request a signed cart. The bank independently recomputes the total and checks the customer's spending authority.

| Task | What the model does | What code or a person decides |
| --- | --- | --- |
| Draft a spending rule | Extracts budgets, categories and limits from Georgian text or asks for clarification. | Code validates the rule and generates the summary the customer confirms. |
| Shop | Calls tools to search catalogs, compare offers and request payment for a selected cart. | The bank checks signatures, rules and available budget. An eligible exception requires the customer's approval for that cart. |
| Screen shop listings | Reviews untrusted merchant text after the code-based filter and can flag a suspicious listing. | The bank excludes flagged shops from search and payment until an analyst clears the flag. |
| Explain a dispute | Reads case evidence through read-only tools and cites records in its explanation. | A decision table recommends an outcome. An analyst confirms before a refund runs. |

The fixture run scripts the rule and shopping steps, screens listings with code rules and uses the dispute table's explanation. For an example of a live call, the team recorded a purchase of two litres of milk for 13.20 GEL including delivery, followed by a simulated capture. [Live rehearsal evidence](./docs/integration/live-evidence.json)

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

A lost provider response leaves the payment `unknown` and its budget reserved. The bank checks provider details before changing the state. Replaying the same signed request and idempotency key returns its recorded decision. [Payment flow and design trade-offs](./PLAN.md) · [Team and ownership](./AGENTS.md#2-who-owns-what)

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
