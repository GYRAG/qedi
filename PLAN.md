# Qedi

**Agent keys for Georgian banks.** The bank turns a customer's card into a key with a budget and rules built in. An AI agent pays with the key and never sees the card. The bank checks every payment, asks the customer about anything unusual, and keeps a signed record nobody can change.

GAIA National AI Hackathon 2026 · Agentic Payments and AI E-commerce · Dec 5–6

---

## Contents

1. [Problem and idea](#1-problem-and-idea)
2. [How the brief is covered](#2-how-the-brief-is-covered)
3. [Architecture](#3-architecture)
4. [Agent keys and budgets](#4-agent-keys-and-budgets)
5. [Signatures, standards and sealing](#5-signatures-standards-and-sealing)
6. [Flow: setting up a key](#6-flow-setting-up-a-key)
7. [Flow: a purchase](#7-flow-a-purchase)
8. [Payment checks](#8-payment-checks)
9. [Flow: over-limit approval](#9-flow-over-limit-approval)
10. [Shop-data filter](#10-shop-data-filter)
11. [Payment rails](#11-payment-rails)
12. [Revoking a key](#12-revoking-a-key)
13. [Disputes](#13-disputes)
14. [The three AI agents](#14-the-three-ai-agents)
15. [Measurable security](#15-measurable-security)
16. [Failure handling](#16-failure-handling)
17. [Real vs mock](#17-real-vs-mock)
18. [Trade-offs and scaling](#18-trade-offs-and-scaling)
19. [Stack and repo](#19-stack-and-repo)
20. [Timeline and roles](#20-timeline-and-roles)
21. [Demo script](#21-demo-script)
22. [Q&A prep and limitations](#22-qa-prep-and-limitations)
23. [Check today](#23-check-today)

---

## 1. Problem and idea

**Problem.** AI assistants can already find and compare products, but they can't pay. Georgian banks give agents no way in, and handing an agent your card number is like giving a stranger your wallet: it could overspend, get tricked by a shady shop, or leak the card. When something goes wrong, nobody can prove what the customer actually agreed to, so the bank is left guessing whose fault it was.

**Idea.** We turn your card into a key you can hand to your AI, with your budget and rules built in, like "up to 300₾ a month, only on groceries and pharmacy." The AI never sees your card. The bank checks every payment against your rules, asks you when something looks off, and you can switch the key off whenever you want. Every purchase is recorded where nobody can change it, so problems get settled in minutes instead of weeks.

**Who runs it.** The bank, as its own product, under its existing license. We sell it to banks, not around them.

**30-second pitch.**
> Today you can't safely let an AI pay for you. We turn your card into an agent key with your limits built in. The bank checks every payment against your rules, blocks tricks, asks you when something is unusual, and keeps a record nobody can change. If something goes wrong, it's settled in minutes, not weeks.

**Value.**

| Who | What they get |
|---|---|
| Customers | Let an AI shop safely, with limits they control and can switch off anytime |
| Banks | A new product line, fewer and faster disputes, no card numbers inside AI systems, runs on TBC's existing payment API |
| Shops | Orders from any agent through one connection |
| The market | One open way to do agent payments on Georgian rails; any Georgian bank can adopt it |

---

## 2. How the brief is covered

| Brief requirement | Where it's covered |
|---|---|
| LLM with tool calling | Shopping agent and dispute agent use Claude tool calling |
| Agentic workflow, dynamic decisions | Shopping agent plans its own steps and re-plans on failure; dispute agent investigates with tools |
| MCP | The bank layer is an MCP server for agents; each shop is an MCP server |
| AP2 / UCP / ACP | Rule = AP2 intent mandate, signed cart = cart mandate, receipt = payment mandate; shops expose UCP-style checkout |
| Sandbox payments only | TBC Checkout sandbox, Solana devnet |
| Agent completes purchase on its own | Within the rule, no human needed |
| Human control, clear limits | Agent keys with budgets; fingerprint approval for anything outside |
| Protection from manipulation | Shop-data filter, payment checks, measured attack scorecard |
| Audit log | Signed receipts sealed on Solana; console shows every decision with its reason |
| Declines, callbacks, refunds | TBC lifecycle: hold, verified callback, capture, cancel; agent handles declines |
| Separate components; control independent of the agent | Agent, shops, bank layer and payment rails are separate processes; checks run at the bank |
| Demo shows a failure | Racing payments, revoked key, attack, dispute |
| README: design, real vs mock, trade-offs, errors, scaling | Sections 3, 16, 17, 18 |

---

## 3. Architecture

Every box is a separate process. The agent never talks to shops or payment rails directly.

```mermaid
flowchart TD
    AG["Any AI agent<br/>(demo: Claude)"]
    CU["Customer<br/>(bank-style web app)"]

    subgraph BANK["Bank layer: Qedi (control)"]
        MCP["MCP server for agents"]
        FIL["Shop-data filter"]
        CHK["Payment checks<br/>(agent keys, rules, budgets)"]
        APR["Approvals"]
        REC["Signed receipts"]
        DIS["Dispute agent"]
    end

    SHOPS["Shops A, B, C<br/>(MCP, UCP-style checkout)"]
    TBC["TBC Checkout sandbox<br/>saved card, hold, capture, refund"]
    SOL["Solana devnet<br/>receipt seals, optional USDC"]
    CON["Bank console"]

    AG -- "agent key + signed requests" --> MCP
    CU -- "rule + fingerprint" --> CHK
    MCP -- "search, carts" --> FIL
    FIL <--> SHOPS
    MCP -- "pay" --> CHK
    CHK -- "outside the rule" --> APR
    APR -- "allow?" --> CU
    CHK -- "charge" --> TBC
    CHK --> REC
    REC -- "sealed every minute" --> SOL
    DIS --> REC
    CON -.-> CHK
    CON -.-> DIS
```

| Part | What it does |
|---|---|
| **Customer app** | Save a card, write rules, confirm with fingerprint, see keys and budgets, approve requests, revoke, file complaints. Generic bank styling, no real bank branding |
| **Bank layer** (the control part) | Issues agent keys, stores rules and budgets, filters shop data, checks every payment, handles approvals, signs receipts, seals them on Solana, runs the dispute agent |
| **Shops** | 3 fictional Georgian shops as MCP servers with UCP-style checkout. Each signs its carts |
| **Demo agent** | A Claude shopping agent. It connects to **one** MCP server, the bank layer, which relays shop calls |
| **Bank console** | Live feed of agent payments with decisions and reasons, dispute queue, attack scorecard, seal checker |
| **Payment rails** | TBC Checkout sandbox (main), Solana devnet (seals + optional USDC rail) |

---

## 4. Agent keys and budgets

A key is a **pointer, not money**. It points to a rule at the bank, and the rule says which saved card pays.

**Rule fields**

| Field | Example |
|---|---|
| Total budget | 1,000₾, then the key stops |
| Period budget | 300₾ a month, resets on the 1st |
| Per order | max 100₾ |
| Per category | food 200₾, pharmacy 100₾ |
| Allowed shops | Shop A, Shop B, Shop C |
| Expiry | Jan 31 |
| Over the limit | ask me / decline |

**Rules for the key itself**

- **Tied to one agent.** The agent registers its own signing key when it gets the agent key. Every request must carry that agent's signature, so a stolen key string alone can't pay.
- **Checked on every payment.** No cached approvals, so revoking works instantly.
- **Only the customer can change it**, with a fingerprint. An agent asking for a bigger budget is blocked and recorded.

**Budget tracking**

| Event | Effect on budget |
|---|---|
| Payment approved | Hold is counted immediately |
| Payment captured | Stays counted |
| Refund | Amount goes back into the budget |
| New period | Period "spent" resets to 0 |

**Race-safe check.** The budget check and the hold happen in one database transaction, so two payments sent at the same moment can't both slip under the limit.

```mermaid
flowchart TD
    PA["Payment A: 70₾"] --> TX
    PB["Payment B: 70₾<br/>(same moment)"] --> TX
    TX["One transaction at a time<br/>(SQLite single writer)"] --> CALC["spent + pending holds + this payment"]
    CALC --> Q{"Fits the 100₾<br/>left this month?"}
    Q -- "yes: A arrives first" --> H["Hold A<br/>30₾ left"]
    Q -- "no: B arrives second" --> X["Decline B<br/>budget exceeded"]
```

**Stronger variants (pitch, optional build)**

- **Agent pocket:** a separate sub-account the customer tops up. The budget is the balance, so the agent can't spend money that isn't there. No public API opens bank accounts, so this is simulated.
- **Solana allowance:** Solana tokens have a built-in "this key may spend up to X from my account" feature. The cap is enforced by the blockchain itself.

---

## 5. Signatures, standards and sealing

Signing = take a fingerprint (hash) of the exact data and stamp it with a secret key. Change one character and the check fails.

| What is signed | AP2 name | Signed by | How |
|---|---|---|---|
| The rule | Intent mandate | Customer | Passkey (fingerprint / Face ID) via WebAuthn |
| An over-limit approval | — | Customer | Same passkey, for that one cart |
| The cart: items, per-item category, prices, fees, total, shop ID, expiry | Cart mandate | Shop | Ed25519 (Node built-in `crypto`) |
| The payment request | — | Agent | Ed25519, agent's registered key |
| The receipt: rule hash, cart hash, approval reference (if over-limit), TBC payment ID, time | Payment mandate | Bank | Ed25519 |

**What each signature proves in a dispute**

- Customer signature: this exact rule was agreed, and nobody widened it later.
- Shop signature: the shop offered these items at this price; the agent couldn't invent a cart.
- Bank receipt: this payment was made under this rule for this cart.
- Solana seal: none of the above was changed afterwards, not even by the bank.

**Same-price swaps are caught too.** The receipt binds the exact cart, not just the total. If an item is swapped after the customer signed — even for a different product at the same price (Uno → Nano, both 28₾) — the cart hash changes and the receipt no longer verifies. A budget check alone would miss this, because the total still fits.

**What the seal proves, and what it doesn't.** The seal is tamper-evidence plus a timestamp for off-chain signatures: it proves the rule, cart and receipt existed and were not changed afterwards. It is not on-chain settlement — money moves through TBC — and it does not prove the customer's unspoken intent, only what they signed. Unclear intent still goes to a human (section 13).

**Sealing**

```mermaid
flowchart LR
    R1["Receipt 1"] --> F["Fingerprint each receipt"]
    R2["Receipt 2"] --> F
    R3["Receipt N"] --> F
    F --> M["Combine into one Merkle root<br/>every minute"]
    M --> SOL["Write root to Solana devnet<br/>(memo program)"]
    SOL --> V["Anyone can verify a receipt:<br/>recompute its fingerprint,<br/>confirm it is in the root"]
```

One Solana transaction a minute, no matter how many payments.

---

## 6. Flow: setting up a key

```mermaid
sequenceDiagram
    actor Cu as Customer
    participant App as Customer app
    participant T as TBC Checkout
    participant B as Bank layer
    participant RC as Rule converter (Claude)
    participant Ag as Agent

    Cu->>App: Save my card
    App->>T: Open TBC payment page with save card
    Cu->>T: Types card details (only TBC sees them)
    T-->>B: Saved-card ID (recId) + masked number
    Cu->>App: "Up to 300₾ a month on food and pharmacy, max 100₾ per order"
    App->>RC: Convert text to a rule
    RC-->>B: Structured rule (JSON)
    B->>B: Validate rule, write summary with code (not AI)
    B-->>App: "Food + pharmacy, 300₾/month, 100₾ per order, until Jan 31"
    Cu->>App: Confirms with fingerprint
    App->>B: Rule signed by passkey
    Ag->>B: Registers its public key
    B-->>Ag: Agent key (points to rule + saved card)
```

---

## 7. Flow: a purchase

```mermaid
sequenceDiagram
    actor Cu as Customer
    participant Ag as Agent
    participant B as Bank layer
    participant S as Shops
    participant T as TBC Checkout
    participant Sol as Solana

    Cu->>Ag: "Buy groceries for the week, around 60₾"
    Ag->>B: Search (agent key + signature)
    B->>S: Search all allowed shops
    S-->>B: Products
    B->>B: Filter hidden instructions
    B-->>Ag: Clean results
    Ag->>Ag: Compare shops, write decision record
    Ag->>B: Create cart at Shop B
    B->>S: Create cart
    S-->>B: Signed cart (58₾)
    B-->>Ag: Signed cart
    Ag->>B: Request payment (signed cart + agent signature)
    B->>B: Payment checks + reserve budget
    alt Fits the rule
        B->>T: Hold on saved card (execution)
        T-->>B: Callback with payment ID
        B->>T: Fetch payment details to verify
        B->>B: Sign receipt
        B-->>Ag: Paid (held until delivery)
        B-->>Cu: "Paid 58₾ to Shop B"
    else Over the limit
        B-->>Cu: Approval request (section 9)
        B-->>Ag: Pending approval
    else Fails a check
        B-->>Ag: Declined with reason
        Ag->>Ag: Re-plan or tell the customer
    end
    B->>Sol: Seal receipts (once a minute)
```

---

## 8. Payment checks

Plain code, no AI. Every agent payment runs through this.

```mermaid
flowchart TD
    R["Payment request"] --> K{"Key active<br/>and not expired?"}
    K -- no --> D["Decline"]
    K -- yes --> AS{"Signed by the key's<br/>own agent?"}
    AS -- no --> D
    AS -- yes --> CS{"Cart signature valid,<br/>cart not expired?"}
    CS -- no --> D
    CS -- yes --> DUP{"Same payment ID<br/>already processed?"}
    DUP -- yes --> SAME["Return the earlier result<br/>(no second charge)"]
    DUP -- no --> AMT{"Charge equals the<br/>signed total?"}
    AMT -- no --> D
    AMT -- yes --> SH{"Shop allowed?"}
    SH -- no --> ASK["Ask the customer<br/>(or decline, per rule)"]
    SH -- yes --> CAT{"Every item in an<br/>allowed category?"}
    CAT -- no --> ASK
    CAT -- yes --> BUD{"Within per-order, period,<br/>category and total budgets?"}
    BUD -- no --> ASK
    BUD -- yes --> OK["Approve:<br/>reserve budget and charge"]
    ASK --> ANS{"Customer approves<br/>with fingerprint?"}
    ANS -- yes --> OK
    ANS -- no --> D
```

Every outcome is recorded with its reason and shown in the bank console.

---

## 9. Flow: over-limit approval

```mermaid
sequenceDiagram
    participant Ag as Agent
    participant B as Bank layer
    actor Cu as Customer

    Ag->>B: Pay 140₾ at Shop C (limit is 100₾ per order)
    B->>B: Create approval request, charge nothing yet
    B-->>Ag: Pending approval
    B-->>Cu: "Your agent wants 140₾ at Shop C. Allow?"
    alt Customer approves
        Cu->>B: Signs this cart with fingerprint
        B->>B: Reserve budget, charge, sign receipt
        B-->>Ag: Paid
    else Customer declines
        Cu->>B: Decline
        B-->>Ag: Declined, customer said no
    end
```

---

## 10. Shop-data filter

Shop data passes through the bank layer on its way to the agent. This protects the agent's decisions. The payment checks (section 8) still apply even if the agent gets tricked.

```mermaid
flowchart LR
    S["Shop data<br/>(names, descriptions)"] --> R1{"Fixed rules:<br/>hidden characters, HTML comments,<br/>instruction-like text"}
    R1 -- flagged --> RM["Replace with [removed],<br/>record it, flag the shop"]
    R1 -- clean --> AI{"AI classifier<br/>(Claude, low effort,<br/>cached per text fingerprint)"}
    AI -- flagged --> RM
    AI -- clean --> OUT["Pass to agent"]
    RM --> OUT
```

Caching by text fingerprint means AI cost grows with catalog changes, not with the number of payments.

---

## 11. Payment rails

### TBC Checkout (main rail)

Your platform is the merchant of record. A saved card works only with the merchant account that saved it.

| Step | TBC API |
|---|---|
| Save the card | Customer pays or verifies once on TBC's page with save card; we get `recId` + masked number |
| Hold | `POST /v1/tpay/payments/execution` with `recId` |
| Verify | Callback carries only the payment ID; fetch `GET /v1/tpay/payments/{payId}` before trusting it |
| Capture after delivery | `POST /v1/tpay/payments/{payId}/completion` |
| Refund | `POST /v1/tpay/payments/{payId}/cancel`; a held payment cancels in full only, partial refunds after completion |
| Kill the key for good | `POST /v1/tpay/payments/{recId}/delete` |
| Pay the shop | Split payment if supported on saved-card charges; otherwise payout in our own ledger (mock) |

**Sandbox reality — confirm with the TBC mentor first.** From TBC's public docs, the E-Commerce API has no open self-service sandbox: testing needs a registered merchant, is capped around 100₾, and charges are real (about 1₾). Saved-card execution and split payment need the bank to switch them on. Until the mentor confirms test access, the demo runs against a TBC-shaped simulator that speaks the same endpoints, lifecycle and callback — clearly labelled, test amounts only. Our results will say exactly which calls ran against the bank and which against the simulator.

```mermaid
stateDiagram-v2
    [*] --> Held: execution on saved card
    [*] --> Declined: card declined
    Held --> Captured: delivered, completion
    Held --> Released: refund before capture, cancel in full
    Captured --> Refunded: refund after capture, full or partial cancel
    Captured --> [*]
    Released --> [*]
    Refunded --> [*]
    Declined --> [*]
```

### Solana devnet

- **Seals (required):** Merkle root of receipts every minute via the memo program.
- **USDC rail (optional, cut first):** a foreign agent pays in USDC. The customer's token account gives the bank layer's key an allowance equal to the budget, enforced on-chain with no custom program. The shop gets lari through a mocked conversion at the National Bank of Georgia rate. Use your own devnet test token so you can fund any amount.

---

## 12. Revoking a key

```mermaid
flowchart LR
    C["Customer taps Revoke"] --> B["Bank layer marks key revoked"]
    B --> N["Next payment request"]
    N --> D["Declined instantly<br/>(status checked every time)"]
    B --> T["Optional: delete saved card at TBC<br/>(key can never pay again)"]
    B --> L["Recorded in the audit log"]
```

---

## 13. Disputes

The dispute agent gathers evidence with tools; a fixed liability table makes the call when the facts are clear. Because the rule and cart are signed by the customer and the shop and sealed on Solana, the case is settled on what each side actually signed — not on the bank's own database, which only one party controls. This protects the customer from a silent swap and the shop from a false claim.

```mermaid
flowchart TD
    C["Customer files a complaint"] --> G["Dispute agent gathers evidence:<br/>rule, signed cart, receipt,<br/>delivery events, Solana seal"]
    G --> V{"Receipt matches<br/>its Solana seal?"}
    V -- no --> H["Human analyst<br/>(record tampered)"]
    V -- yes --> W{"Purchase within<br/>the signed rule?"}
    W -- no --> AP["Agent's provider pays<br/>refund to customer"]
    W -- yes --> DL{"Delivered as ordered?"}
    DL -- no --> RF["Shop refunds<br/>TBC cancel, budget restored"]
    DL -- yes --> CUS["Customer's purchase<br/>claim rejected, with evidence"]
    DL -- unclear --> H
```

| Situation | Who pays |
|---|---|
| Within the rule, delivered | Customer (it was their purchase) |
| Outside the rule | Agent's provider |
| Not delivered / wrong item | Shop refunds |
| Unclear or tampered | Human analyst decides, evidence already gathered |

---

## 14. The three AI agents

All three run on Claude Opus 5.5 (`claude-opus-5-5`).

| Agent | Job | Notes |
|---|---|---|
| **Rule converter** | Georgian text → structured rule | Structured output; code validates the rule and writes the summary the customer confirms, so the customer reads exactly what gets enforced |
| **Shopping agent** | Searches, compares, builds a cart, requests payment | No scripted flow; writes a decision record ("chose Shop B: 12₾ cheaper, all in stock"); re-plans when items sell out or payments are declined |
| **Dispute agent** | Investigates complaints | Tools: get receipt, rule, cart, delivery events, verify seal; outputs a structured decision with evidence references |

Example consent text: "ჩემს ასისტენტს ნება მიეცი თვეში 300 ლარამდე დახარჯოს საკვებსა და აფთიაქზე, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი"

**Principle:** the AI interprets and investigates; plain code enforces wherever money moves.

Implementation notes: Opus 5.5 rejects forced `tool_choice` and can't turn thinking off, so use `auto` tool choice with `strict: true` schemas and set effort per agent (low for the filter classifier, medium for shopping, high for disputes).

---

## 15. Measurable security

**Attack suite (~40 scripted attacks)**

- Hidden instructions in product descriptions
- Fake shop
- Tampered cart price
- Expired cart
- Agent asks for a bigger budget
- Two payments at once
- Duplicate payment
- Replayed request
- Stolen key without the agent's signature
- Revoked key
- Currency trick

```mermaid
flowchart LR
    A["Attack suite"] --> X["Agent alone<br/>(card details, no checks)"]
    A --> Y["Agent through Qedi"]
    X --> SX["Count attacks that reached payment"]
    Y --> SY["Count attacks that reached payment"]
    SX --> SC["Scorecard in the console"]
    SY --> SC
```

Measure real numbers live. Don't make them up.

**Rule-converter test.** ~50 real Georgian phrasings, each with its expected rule. Report accuracy.

---

## 16. Failure handling

| Failure | Handling |
|---|---|
| Two payments at once | One transaction at a time; holds count immediately |
| Same payment sent twice | Payment ID makes the second call return the first result |
| Price changed after signing | Charge must equal the signed total; a changed price means a new cart and new checks |
| Hidden fees | Fees are in the signed total |
| Key revoked mid-purchase | Status checked on every payment |
| Stolen key | Needs the agent's signature; capped by limits; revocable |
| Hidden instructions in shop data | Filter removes them; payment checks still apply |
| Card declined | Agent tells the customer and re-plans |
| TBC callback lost | Poll payment details; reconcile open payments on startup |
| Bank layer down | Nothing gets paid (fails safe); agent retries later, payment IDs make retries harmless |
| Currency conversion | Budgets in lari; rate locked and recorded at charge time |
| Subscriptions | Not allowed by default; separate rule type later |
| Item sold out after search | Agent re-plans |

---

## 17. Real vs mock

| Real | Mock |
|---|---|
| Claude agents, MCP servers, filter, payment checks, budgets | Shops and catalogs (fictional) |
| Passkeys and Ed25519 signatures | Delivery events |
| TBC sandbox: the calls the mentor enables (saved card, hold, capture, refund) | TBC-shaped simulator for the rest, labelled; shop payouts if split is off |
| Solana devnet seals (and USDC allowance) | USDC-to-lari conversion |
| Attack suite and scorecard | Agent pocket (sub-account) |
| | All money (sandbox and devnet only) |

---

## 18. Trade-offs and scaling

**Trade-offs**

| Choice | Why | Cost |
|---|---|---|
| Agent connects only to the bank layer | One integration per agent, filter on all shop data | Extra hop, bank layer is a critical path |
| Platform is merchant of record at TBC | Saved cards are tied to the merchant that saved them | Platform has to pay out shops |
| AI interprets, code enforces | Money decisions are predictable and testable | Rules must be explicit |
| SQLite single writer | Race-safe budgets with no extra locking code | Postgres with row locks at real volume |
| Seal once a minute | One Solana transaction regardless of volume | Up to a minute before a receipt is sealed |
| Fail safe on outage | Never pays without checks | No payments while down |

**Scaling**

- **Integrations:** N agents × M shops becomes N + M. Each agent and each shop connects once.
- **Banks:** open spec; Bank of Georgia or banks in neighboring countries can run it on their own rails.
- **AI cost:** filter cost grows with catalog changes, not payments; payment checks are plain code.
- **Sealing:** one Solana transaction a minute at any volume.
- **Database:** move from SQLite to Postgres with row-level locks per key.

---

## 19. Stack and repo

- TypeScript, Node 22, Fastify, SQLite (`better-sqlite3`)
- `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`
- `@simplewebauthn/server` + `@simplewebauthn/browser` (passkeys work on localhost)
- Node built-in `crypto` for Ed25519
- `@solana/web3.js`, `@solana/spl-token`
- React + Vite (one app: customer page + bank console page)
- cloudflared tunnel for TBC callbacks

```
apps/web/          customer app + bank console
services/bank/     keys, rules, budgets, filter, checks, approvals, receipts,
                   sealing, dispute agent, TBC + Solana adapters, MCP server for agents
services/shops/    3 shop MCP servers + Georgian catalogs (JSON)
services/agent/    demo shopping agent
redteam/           attack scenarios + scorecard runner
evals/             rule-converter test set
docs/              architecture, trade-offs, failure cases, scaling, limitations
```

Create the repo today: the brief bans projects started before the hackathon, and judges may check commit dates.

---

## 20. Timeline and roles

4 people; merge roles if fewer.

| Role | Owns |
|---|---|
| A | Agents (rule converter, shopping, dispute) and shops |
| B | Bank layer: keys, budgets, checks, filter, receipts |
| C | TBC integration, Solana seals, USDC allowance |
| D | Web app, attack suite, README, video |

| When | Goal | Cut if behind |
|---|---|---|
| Day 1, first 2 hours | Repo; TBC sandbox credentials, test cards, saved-card answer; shop catalogs; demo script frozen | — |
| Day 1, midday | One full purchase: rule → key → agent shops → checks → TBC hold → callback → receipt | — |
| Day 1, evening | Passkeys, approvals, filter, race-safe budgets, revoke, Solana seals | — |
| Day 2, morning | Dispute agent, refunds, delivery events, attack suite, rule-converter test | USDC allowance rail |
| Day 2, midday | Console polish, README | "Any agent" bonus |
| Day 2, afternoon | 2-minute video, two rehearsals, code freeze | — |

---

## 21. Demo script

10 minutes: ~1 problem, ~6 demo, ~3 Q&A.

1. **Card and rule.** Card typed on TBC's sandbox page, never in our system. Rule written in Georgian, summary shown, fingerprint confirm, key issued.
2. **Purchase.** "Buy groceries for the week, around 60₾." Agent compares 3 shops, requests payment; console shows approved with reasons; TBC hold.
3. **Attack.** A listing hides an instruction; it's removed and highlighted in the console.
4. **Over the limit.** 140₾ cart → customer approves with fingerprint.
5. **Failure.** Two payments at once → second declined. Revoke key → next payment declined instantly.
6. **Complaint.** "Never delivered" → dispute agent → refund → TBC hold cancelled, budget restored.
7. **Scorecard.** Measured attack results without and with Qedi.
8. **Seal.** Verify a receipt against its Solana record on Explorer.
9. **Bonus.** The same agent key works from Claude Desktop: any agent can connect.

---

## 22. Q&A prep and limitations

| Question | Answer |
|---|---|
| Who's liable? | The record shows what was agreed and what happened; fixed rules assign who pays; unclear cases go to a human |
| Can a tricked agent buy junk within the rules? | Yes. Damage is capped by the budget and refundable; the filter and allowed-shops list cut the odds |
| Doesn't the record just prove what was signed, not what the person wanted? | Correct. We decide whether the purchase matched what was signed, not intent. Clear cases are automatic, unclear ones go to a human |
| Isn't a same-price swap invisible to a budget check? | Yes, so we bind the exact cart, not just the total. Swapping Uno for a same-price Nano after signing changes the cart hash and fails |
| What does Solana actually add? | A tamper-evident timestamp of the signatures — no money moves on-chain. It makes disputes neutral; it is not the payment rail |
| Is this really running on TBC? | Only the calls the mentor enables; the rest runs on a labelled TBC-shaped simulator with test amounts. We say exactly which is which |
| Merchant category codes are too rough | We don't use them; categories come per item in the shop-signed cart |
| Banks won't trust third parties | The bank runs it, as its own feature, under its own license |
| Visa and Mastercard are building this | For card networks. Local rails and small Georgian shops are the gap the brief names; we can work alongside their agent tokens |
| Small market, slow bank procurement | Licensed to banks per transaction; neighboring countries have the same gap; TBC is in the room |
| What if you're down? | Nothing gets paid; payment IDs make retries safe |
| Too restrictive vs too risky? | The rule is the dial. Default is cautious (small budgets, ask for anything new); customers loosen it as trust grows |

---

## 23. Check today

- [ ] TBC sandbox: credentials, test cards, saved cards (`recId`), callback setup, split payments on saved-card charges
- [ ] Solana partner prize rules, if any
- [ ] Passkeys on the demo laptop
- [ ] Repo created, first commit today

---

### Sources

- [TBC: execute recurring payment](https://developers.tbcbank.ge/docs/checkout-execute-recurring-payment)
- [TBC: complete pre-authorized payment](https://developers.tbcbank.ge/docs/checkout-complete-pre-authorized-payment)
- [TBC: cancel payment](https://developers.tbcbank.ge/docs/checkout-cancel-checkout-payment)
- [TBC: delete saved card](https://developers.tbcbank.ge/docs/checkout-delete-recurring-payment)
- [TBC: callback URL](https://developers.tbcbank.ge/docs/checkout-callback-url)
- [TBC: split payment](https://developers.tbcbank.ge/docs/checkout-create-checkout-payment-with-split)
- [TBC: get payment details](https://developers.tbcbank.ge/docs/checkout-get-checkout-payment-details)
