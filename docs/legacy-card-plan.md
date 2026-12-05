# Qedi

**Agent keys for Georgian banks.** The bank turns a customer's card into a key with a budget and rules built in. An AI agent pays with the key and never sees the card. The bank checks every payment, asks the customer about anything unusual, and keeps a signed record no one can quietly change once it's sealed.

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

**Idea.** We turn your card into a key you can hand to your AI, with your budget and rules built in, like "up to 300₾ a month, only on groceries and pharmacy." The AI never sees your card. The bank checks every payment against your rules, asks you when something looks off, and you can switch the key off whenever you want. Every purchase is signed and sealed, so no one can quietly change the record, and clear-cut problems get settled in minutes instead of weeks.

**Who runs it.** The bank, as its own product, under its existing license. We sell it to banks, not around them.

**Demo vs production.** In the demo, Qedi runs merchant-side: our platform is the merchant of record on TBC Checkout, the shops are fictional and shop payouts are mocked. That shows the checks working, not issuer-level control. In production, the bank runs the same checks on its own card-authorization path, so they cover any shop, not only ours.

**30-second pitch.**
> Today you can't safely let an AI pay for you. We turn your card into an agent key with your limits built in. The bank checks every payment against your rules, blocks tricks, asks you when something is unusual, and keeps a record no one can quietly change. Clear-cut problems are settled in minutes, not weeks.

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
| AP2 / UCP / ACP | AP2-inspired, no compliance claim: rule ≈ intent mandate, shop-signed cart ≈ cart mandate, agent-signed payment request ≈ payment mandate; the bank receipt is our own addition. Shops expose UCP-style checkout |
| Sandbox payments only | TBC Checkout test access if the mentor enables it, otherwise a labelled TBC-shaped simulator; Solana devnet |
| Agent completes purchase on its own | Within the rule, no human needed |
| Human control, clear limits | Agent keys with budgets; passkey approval for anything outside |
| Protection from manipulation | Shop-data filter, payment checks, measured attack scorecard |
| Audit log | Signed receipts sealed on Solana; console shows every decision with its reason |
| Declines, callbacks, refunds | TBC lifecycle: hold, verified callback, capture, cancel; lost responses become "unknown" and are reconciled, never retried blind; agent handles declines |
| Separate components; control independent of the agent | Agent, shops, bank layer and payment rails are separate processes; checks run at the bank |
| Demo shows a failure | Racing payments, resent order, lost TBC response, revoked key, attack, dispute |
| README: design, real vs mock, trade-offs, errors, scaling | Sections 3, 16, 17, 18 |

---

## 3. Architecture

Every box is a separate process. The agent never talks to shops or payment rails directly.

```mermaid
flowchart TD
    AG["AI agent<br/>(demo: Claude)"]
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
    TBC["TBC Checkout<br/>(or labelled simulator)<br/>saved card, hold, capture, refund"]
    SOL["Solana devnet<br/>receipt seals, optional USDC"]
    CON["Bank console"]

    AG -- "agent key + signed requests" --> MCP
    CU -- "rule + passkey" --> CHK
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
| **Customer app** | Save a card, write rules, confirm with a passkey, see keys and budgets, set a task cap, approve requests, revoke, file complaints. Generic bank styling, no real bank branding |
| **Bank layer** (the control part) | Issues agent keys, stores rules and budgets, filters shop data, checks every payment, handles approvals, signs receipts, seals them on Solana, runs the dispute agent |
| **Shops** | 3 fictional Georgian shops as MCP servers with UCP-style checkout. Each signs its carts |
| **Demo agent** | A Claude shopping agent. It connects to **one** MCP server, the bank layer, which relays shop calls |
| **Bank console** | Live feed of agent payments with decisions and reasons, unknown payments to reconcile, dispute queue with analyst confirm, attack scorecard, seal checker. Every TBC call is labelled "TBC" or "simulator" |
| **Payment rails** | TBC Checkout (main; labelled simulator until test access is confirmed), Solana devnet (seals + optional USDC rail) |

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
| Expiry | Jan 31 (default: 30 days) |
| Over the limit | ask me / decline |

**Rules for the key itself**

- **Tied to one agent.** The customer confirms the rule and the agent's public signing key in one passkey prompt. Every request must carry that agent's signature, so a stolen key string alone can't pay.
- **Checked on every payment.** No cached approvals, so revoking works instantly.
- **Only the customer can change it**, with a passkey. An agent asking for a bigger budget is blocked and recorded.
- **Task cap (optional).** When the customer gives the agent a task ("groceries, up to 60₾, today"), the customer app can also send the bank a cap for it. It only narrows the rule, so it needs no passkey. It always comes from the customer app, never from the agent.

**MVP simplification.** One active rule, one key and one saved card per customer, so per-key budgets are per-card budgets. Limits across several keys come later.

**Residual risk.** If an attacker steals both the agent's runtime and its private key, they can spend up to the remaining budget until the customer revokes the key. The budget, the expiry and instant revoke cap the damage.

**Budget tracking.** A ledger row for every reservation, capture, release and refund, in integer tetri.

| Event | Effect on budget |
|---|---|
| Payment approved | Reservation counts immediately |
| TBC outcome unknown | Reservation stays counted until reconciled |
| Payment captured | Stays counted (only the captured amount, if less than the hold) |
| Hold released | Amount goes back, once |
| Refund | Amount goes back to the period the charge counted in, once per TBC event, never more than was captured |
| New period | Period "spent" resets to 0 (calendar week or month, Tbilisi time) |

**Race-safe check.** The budget check and the reservation happen in one database transaction, so two payments sent at the same moment can't both slip under the limit. The TBC call happens after that transaction commits, never inside it.

```mermaid
flowchart TD
    PA["Payment A: 70₾"] --> TX
    PB["Payment B: 70₾<br/>(same moment)"] --> TX
    TX["One transaction at a time<br/>(SQLite single writer)"] --> CALC["spent + reserved + this payment"]
    CALC --> Q{"Fits the 100₾<br/>left this month?"}
    Q -- "yes: A arrives first" --> H["Reserve A<br/>30₾ left"]
    Q -- "no: B arrives second" --> X["Decline B<br/>budget exceeded"]
```

**Stronger variants (pitch, optional build)**

- **Agent pocket:** a separate sub-account the customer tops up. The budget is the balance, so the agent can't spend money that isn't there. No public API opens bank accounts, so this is simulated.
- **Solana allowance:** Solana tokens have a built-in "this key may spend up to X from my account" feature. The cap is enforced by the blockchain itself.

---

## 5. Signatures, standards and sealing

Signing = take a fingerprint (hash) of the exact data and stamp it with a secret key. Change one character and the check fails.

AP2-inspired, not AP2-compliant: the roles below borrow AP2's three mandates, but we don't claim to match its schemas.

| What is signed | AP2-inspired role | Signed by | How |
|---|---|---|---|
| The rule + the agent it's for | Intent mandate | Customer | Passkey via WebAuthn (unlocked with fingerprint / Face ID) |
| An over-limit approval: cart hash, rule hash, key, amount, expiry | — | Customer | Same passkey, for that one cart |
| The cart: items, per-item category, prices, fees, total, shop ID, delivery address ref, expiry | Cart mandate | Shop | Ed25519 (Node built-in `crypto`) |
| The payment request | Payment mandate | Agent | Ed25519, agent's registered key |
| The receipt: sequence number, rule hash, cart hash, approval reference (if over-limit), state, TBC payment ID, time | — (our addition) | Bank | Ed25519 |

**What each signature proves in a dispute**

- Customer passkey: this exact rule, for this agent, was confirmed on the customer's device, and nobody widened it later.
- Shop signature: the shop offered these items at this price, for this delivery address; the agent couldn't invent a cart.
- Agent signature: the agent the customer named asked for this payment.
- Bank receipt: this payment was made under this rule for this cart.
- Solana seal: none of the above was changed after sealing, not even by the bank.

**Passkey confirmations.** The bank issues a single-use challenge, valid 5 minutes: a hash of the purpose, a hash of what's being confirmed, the customer, a nonce and an expiry. It checks the origin, the RP ID and that the user was verified, and stores the assertion with the exact summary shown. The passkey proves the customer confirmed on their device. We don't claim the biometric itself signs a contract.

**Domain separation.** Every Ed25519 signature covers a domain tag plus the payload (for example `qedi/cart/v1`), so a signature made for one kind of record can't be passed off as another.

**Same-price swaps are caught too.** The receipt binds the exact cart, not just the total. If anyone edits a stored cart afterwards, even swapping Uno for a same-priced Nano (both 28₾), the hash no longer matches the shop's signature, the receipt or the seal. An over-limit approval is bound to one cart hash, so it can't pay for a different cart. A budget check alone would miss this, because the total still fits. It does not stop a shop from shipping the wrong item; that's a delivery dispute (section 13).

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

One Solana transaction a minute, no matter how many payments. Only Merkle roots go on-chain, never personal data. Each receipt carries a sequence number, so a missing receipt is visible once sealed. The console shows each seal as pending or finalized.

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
    App->>Ag: Who are you?
    Ag-->>App: Agent ID + public signing key
    Cu->>App: Confirms rule + agent with passkey
    App->>B: Rule, agent public key, passkey assertion
    B-->>App: Agent key, shown once (points to rule + saved card)
    App->>Ag: Hands over the agent key
```

**Signing in (stretch).** The demo has one customer, `cus_demo`, and no login screen. If time allows, a "Sign in with your bank" button uses **TBC ID**, TBC's OAuth 2.0 / OpenID Connect consent flow. It's self-serve: enable the "TBC ID - Test" product on a developer-portal app and call `test-api.tbcbank.ge`. The bank layer swaps the code for a token on the server, reads the customer's name and phone from `GET /v2/customers`, and maps the login to `cus_demo`. It's the one live TBC test call we can make without a merchant account. The docs list no test users for the consent page, so check that first; the mock login stays as the fallback. In production the bank runs Qedi and already knows its customer, so TBC ID only stands in for that in the demo.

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

    Cu->>Ag: "Buy groceries for the week, up to 60₾"
    Cu-->>B: Optional task cap: 60₾, food, today (from the customer app)
    Ag->>B: Search (agent key + signature)
    B->>S: Search all allowed shops
    S-->>B: Products
    B->>B: Filter hidden instructions
    B-->>Ag: Clean results
    Ag->>Ag: Compare shops, write decision record
    Ag->>B: Create cart at Shop B
    B->>S: Create cart + customer's delivery address ref
    S-->>B: Signed cart (58₾)
    B-->>Ag: Signed cart
    Ag->>B: Request payment (signed cart + agent signature)
    B->>B: Payment checks + reserve budget
    alt Fits the rule
        B->>B: Re-check key, mark "submitting"
        B->>T: Hold on saved card (execution, our payment ID)
        T-->>B: TBC payment ID + status
        B->>T: Fetch payment details to verify
        B->>B: Sign receipt
        B-->>Ag: Paid (held until delivery)
        B-->>Cu: "Paid 58₾ to Shop B"
    else TBC response lost
        B->>B: Mark "unknown", keep the reservation
        B-->>Ag: Outcome unknown, don't retry
        Note over B,T: Reconciled by callback + details, or by an analyst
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
    R["Payment request"] --> DUP{"Idempotency key<br/>seen before?"}
    DUP -- "same request" --> SAME["Return the earlier result<br/>(no second charge)"]
    DUP -- "different request" --> D["Decline<br/>with reason"]
    DUP -- new --> HARD{"Hard checks<br/>pass?"}
    HARD -- no --> D
    HARD -- yes --> FLEX{"Flexible checks<br/>pass?"}
    FLEX -- yes --> OK["Reserve budget,<br/>then charge"]
    FLEX -- no --> RULE{"Rule says ask, and<br/>no approval pending?"}
    RULE -- no --> D
    RULE -- yes --> ASK["Ask the customer<br/>(section 9)"]
```

| Hard checks: always decline | Flexible checks: ask or decline, per the rule |
|---|---|
| Key active and not expired | Shop on the allowed list |
| Signed by the key's own agent, request not stale | Every item in an allowed category |
| Cart signed by the shop, not expired, not used before | Within the task cap, if set |
| Valid cart: quantities 1–99, prices above 0, lari, known products | Within per-order, category, period and total budgets |
| Charge equals the signed total | |
| Delivery address is the customer's | |
| Shop not flagged by the filter | |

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
        Cu->>B: Confirms this exact cart with passkey
        B->>B: Re-run hard checks, use up the approval, reserve, charge, sign receipt
        B-->>Ag: Paid
    else Customer declines
        Cu->>B: Decline
        B-->>Ag: Declined, customer said no
    end
```

**What the approval binds.** The passkey confirms the cart hash, the rule hash, the key, the amount and an expiry equal to the cart's (about 10 minutes). It works once, for that cart only. Hard checks always run again before the reservation, and the approval is used up in the same transaction. Only one approval can be pending per key; other requests that would need one are declined until it's answered, so the customer isn't flooded with prompts.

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

A flagged shop can't be paid at all: it's a hard check, so an approval can't override it. If a flag is a false positive, an analyst clears it in the console. The filter is never the only line of defence; the red-team scorecard runs once with it switched off to prove the payment checks hold on their own.

---

## 11. Payment rails

### TBC Checkout (main rail)

In the demo, our platform is the merchant of record (see "Demo vs production" in section 1). A saved card works only with the merchant account that saved it.

| Step | TBC API (from the public docs, read 2026-12-05; nothing run yet) |
|---|---|
| Save the card | Customer pays or verifies once on TBC's page with save card; we get `recId` + masked number. The bank must enable saved cards for the merchant |
| Hold | `POST /v1/tpay/payments/execution` with `recId`, `preAuth: true` and our `pay_…` id as `merchantPaymentId`; the response carries TBC's `payId` and status |
| Verify | Callback carries only the payment ID; fetch `GET /v1/tpay/payments/{payId}`, then check amount, currency, our payment ID and that the state change is allowed. TBC lists the IPs callbacks come from |
| Lost response | No idempotency header and no lookup by our own ID are documented, so the payment becomes "unknown": reservation kept, no retry, reconciled by callback + details or by an analyst |
| Capture after delivery | `POST /v1/tpay/payments/{payId}/completion`, within 30 days; the amount can be lower than the hold and the rest returns to the customer |
| Refund | `POST /v1/tpay/payments/{payId}/cancel`. A held payment can't be partially cancelled (capture less instead); a partial cancel works once on the day of payment, partial refunds on later days |
| Remove the card | `POST /v1/tpay/payments/{recId}/delete`. Stops every key on that card, so it's a separate action from revoking a key |
| Pay the shop | Split is a separate checkout route that needs bank enrollment and isn't listed for saved-card charges, so payouts are in our own ledger (mock) |

**Sandbox reality — confirm with the TBC mentor first.** Checkout has no separate sandbox host, test cards or test credentials. The docs offer only a Postman collection, which needs a developer-portal login. TBC's [FAQ](https://developers.tbcbank.ge/docs/e-commerce-faq) says a new merchant site gets a **100₾ testing limit** and suggests test payments of about 1₾, after which the merchant asks to go live. Merchant credentials come from TBC's merchant dashboard, where a registered company's director signs in, and saved-card execution and split payment need the bank to switch them on. The FAQ doesn't mention test cards, so test payments are probably real charges. The brief bans real money, so we make no real charges without organizer approval. Until the mentor gives us a test merchant, the demo runs against a TBC-shaped simulator that speaks the same endpoints, lifecycle and callback — clearly labelled, test amounts only. Our results will say exactly which calls ran against the bank and which against the simulator.

Other TBC APIs do have a public test host, `test-api.tbcbank.ge`: TBC ID, business transfers (BIS), installments and exchange rates. Only TBC ID fits Qedi (§6, stretch).

**Payment states.** Every change is checked against this diagram; anything else is an error and an audit event.

```mermaid
stateDiagram-v2
    [*] --> PendingApproval: flexible check failed, rule says ask
    [*] --> Reserved: all checks pass
    [*] --> Declined: hard check failed
    PendingApproval --> Reserved: passkey approval, checks re-run
    PendingApproval --> Declined: customer says no, or cart expires
    Reserved --> Submitting: key re-checked, state saved before the call
    Reserved --> Released: key revoked before sending
    Submitting --> Held: TBC WaitingConfirm
    Submitting --> Declined: TBC Failed
    Submitting --> Unknown: timeout, server error, crash
    Unknown --> Held: reconciled
    Unknown --> Declined: reconciled as failed
    Held --> Captured: delivered, completion
    Held --> Released: cancel
    Captured --> Refunded: full or partial refund
    Captured --> [*]
    Released --> [*]
    Refunded --> [*]
    Declined --> [*]
```

Rules: save the state before every TBC call; never call TBC inside a database transaction; only a definite failure frees the budget; nothing is re-sent automatically; on startup, every "submitting" payment becomes "unknown".

**The payment invariant.** No new charge without a valid, current authorization, a uniquely bound cart and an atomic reservation. An uncertain outcome from TBC is never treated as a failure in order to retry or free the budget. Every charge is a pre-auth hold, so a stray one can still be cancelled.

### Solana devnet

- **Seals (required):** Merkle root of receipts every minute via the memo program.
- **USDC rail (optional, cut first):** a foreign agent pays in USDC. The customer's token account gives the bank layer's key an allowance equal to the budget, enforced on-chain with no custom program. The shop gets lari through a mocked conversion at the National Bank of Georgia rate. Use your own devnet test token so you can fund any amount.

---

## 12. Revoking a key

```mermaid
flowchart LR
    C["Customer taps Revoke"] --> B["Bank layer marks key revoked<br/>(one transaction)"]
    B --> N["Next payment request"]
    N --> D["Declined instantly<br/>(status checked every time)"]
    B --> R["Reserved, not yet sent:<br/>released"]
    B --> H["Already held at TBC:<br/>listed with Cancel hold"]
    B --> L["Recorded in the audit log"]
```

The line is the moment the revoke commits: nothing new is reserved after it, and a reserved payment is re-checked before it's sent. A payment already sent to TBC may still complete; the customer can cancel the hold.

Revoking a key doesn't touch the saved card. **Remove card** is a separate action: it deletes the card at TBC and stops every key on it, and the app says so before it runs.

---

## 13. Disputes

The dispute agent gathers evidence with tools; a fixed table recommends the outcome when the facts are clear, and an analyst confirms it before any refund runs. Because the rule and cart are signed by the customer and the shop, and every receipt is sealed on Solana, the case rests on what each side actually signed, not only on the bank's own database. This protects the customer from a silent swap and the shop from a false claim.

```mermaid
flowchart TD
    C["Customer files a complaint"] --> G["Dispute agent gathers evidence:<br/>rule, signed cart, receipts,<br/>delivery events, Solana seal"]
    G --> V{"Receipts match<br/>their Solana seal?"}
    V -- no --> H["Human analyst<br/>(record tampered)"]
    V -- yes --> W{"Within the signed rule,<br/>or approved by the customer?"}
    W -- no --> OE["Our checks failed:<br/>Qedi refunds"]
    W -- yes --> DL{"Delivered as ordered?"}
    DL -- no --> RF["Shop refunds<br/>TBC cancel, budget restored"]
    DL -- yes --> CUS["Customer's purchase<br/>claim rejected, with evidence"]
    DL -- "unclear or missing" --> H
    OE --> AN["Analyst confirms the<br/>recommendation; refunds run only then"]
    RF --> AN
    CUS --> AN
```

| Situation | Recommended outcome |
|---|---|
| Within the rule (or approved), delivered | Customer's purchase |
| Outside the rule and not approved | Qedi refunds: our checks should have blocked it |
| Not delivered / wrong item | Shop refunds |
| Unclear, missing or contradictory evidence, or tampered record | Human analyst decides, evidence already gathered |

These are proposed scheme rules, in the spirit of card-scheme chargeback reason codes, not a legal ruling. Consumer law and contracts come first, and a signed rule doesn't remove the customer's rights. Delivery events are simulated in the demo and labelled that way.

---

## 14. The three AI agents

All three run on Claude Opus 5.5 (`claude-opus-5-5`).

| Agent | Job | Notes |
|---|---|---|
| **Rule converter** | Georgian text → structured rule | Structured output; asks a clarifying question instead of guessing when the text is ambiguous; code validates the rule and writes the summary the customer confirms, so the customer reads exactly what gets enforced |
| **Shopping agent** | Searches, compares, builds a cart, requests payment | No scripted flow; writes a decision record ("chose Shop B: 12₾ cheaper, all in stock"); re-plans when items sell out or payments are declined |
| **Dispute agent** | Investigates complaints | Tools: get receipt, rule, cart, delivery events, verify seal; outputs a recommendation with evidence references, which an analyst confirms |

Example consent text: "ჩემს ასისტენტს ნება მიეცი თვეში 300 ლარამდე დახარჯოს საკვებსა და აფთიაქზე, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი"

**Principle:** the AI interprets and investigates; plain code enforces wherever money moves.

Implementation notes: Opus 5.5 rejects forced `tool_choice` and can't turn thinking off, so use `auto` tool choice with `strict: true` schemas and set effort per agent (low for the filter classifier, medium for shopping, high for disputes).

---

## 15. Measurable security

**Attack suite (~15 focused, scripted attacks)**

- Hidden instructions in product descriptions
- Agent tricked into a disallowed purchase
- Agent tricked into shipping to another address
- Fake shop
- Tampered cart price or currency
- Shop lies about an item's category (reported as residual risk)
- Expired cart
- Agent asks for a bigger budget
- Two payments at once
- Same order resent with a new request ID
- Same idempotency key with a different cart
- Approval replayed on a changed cart
- Stolen key without the agent's signature
- Revoked key
- Lost TBC response

```mermaid
flowchart LR
    A["Attack suite"] --> X["Agent alone<br/>(card details, no checks)"]
    A --> Y["Agent through Qedi,<br/>filter off"]
    A --> Z["Agent through Qedi,<br/>filter on"]
    X --> SC["Scorecard in the console:<br/>attacks that reached payment"]
    Y --> SC
    Z --> SC
```

Measure real numbers live. Don't make them up. Report how many cases ran, unauthorized charges, money exposed, legitimate purchases that succeeded and false declines. A small synthetic suite is evidence for the demo, not a production security claim.

**Rule-converter test.** ~50 real Georgian phrasings, each with its expected rule. Report accuracy.

---

## 16. Failure handling

| Failure | Handling |
|---|---|
| Two payments at once | One transaction at a time; reservations count immediately |
| Same payment sent twice | The idempotency key returns the first result; the same key with a different request is declined; a used cart can't be paid again |
| TBC response lost after sending | Payment becomes "unknown": reservation kept, no automatic retry, reconciled by callback + details or by an analyst |
| Crash while sending to TBC | On startup, every "submitting" payment becomes "unknown" |
| Repeated or forged callback | Details fetched and matched; repeats ignored; only allowed state changes |
| Refund reported twice | Budget restored once per TBC event |
| Agent tricked into another delivery address | The address comes from the customer's profile and sits in the signed cart; a mismatch declines |
| Key revoked between reservation and sending | Re-checked before sending; reservation released |
| Price changed after signing | Charge must equal the signed total; a changed price means a new cart and new checks |
| Hidden fees | Fees are in the signed total |
| Key revoked mid-purchase | Status checked on every payment |
| Stolen key | Needs the agent's signature; capped by limits; revocable |
| Hidden instructions in shop data | Filter removes them; payment checks still apply |
| Card declined | Agent tells the customer and re-plans |
| TBC callback lost | Poll payment details; reconcile open payments on startup |
| Bank layer down | Nothing gets paid (fails safe); agent retries later with the same idempotency key, so retries can't double-charge |
| Currency conversion | Budgets in lari; rate locked and recorded at charge time |
| Subscriptions | Not allowed by default; separate rule type later |
| Item sold out after search | Agent re-plans |

---

## 17. Real vs mock

| Real | Mock |
|---|---|
| Claude agents, MCP servers, filter, payment checks, budgets | Shops and catalogs (fictional) |
| Passkeys and Ed25519 signatures | Delivery events (labelled simulated in the UI) |
| TBC sandbox: the calls the mentor enables (saved card, hold, capture, refund) | TBC-shaped simulator for the rest, labelled; shop payouts if split is off |
| TBC ID test sign-in, if we get to it | Customer login (`cus_demo`) otherwise |
| Solana devnet seals (and USDC allowance) | USDC-to-lari conversion |
| Attack suite and scorecard | Agent pocket (sub-account) |
| | All money (sandbox and devnet only) |

---

## 18. Trade-offs and scaling

**Trade-offs**

| Choice | Why | Cost |
|---|---|---|
| Agent connects only to the bank layer | One integration per agent, filter on all shop data | Extra hop, bank layer is a critical path |
| Platform is merchant of record at TBC | Saved cards are tied to the merchant that saved them | Platform has to pay out shops; the demo is merchant-side, not issuer-level control |
| Pre-auth hold, capture on delivery | Refunds before delivery are a simple cancel; a stray charge can still be cancelled | Holds lapse after 30 days |
| Unknown outcomes wait for reconciliation | Never risks a second charge | A person may have to resolve one |
| AI interprets, code enforces | Money decisions are predictable and testable | Rules must be explicit |
| SQLite single writer | Race-safe budgets with no extra locking code | Postgres with row locks at real volume |
| Seal once a minute | One Solana transaction regardless of volume | Up to a minute before a receipt is sealed |
| Fail safe on outage | Never pays without checks | No payments while down |
| TBC ID test sign-in (stretch) | A real TBC test call and a bank-verified customer, no merchant account needed | One more redirect; the test consent-page login is undocumented, so the mock login stays |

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
apps/web/                  customer app + bank console
packages/shared/           types, reason codes, canonical JSON, signing, money, ids
services/bank/             keys, rules, budgets, filter, checks, approvals, receipts,
                           audit log, MCP server for agents
services/bank/src/ai/      rule converter, shop-data classifier, dispute agent
services/bank/src/rails/   TBC adapter + mock TBC, Solana seals, USDC allowance
services/shops/            3 shop MCP servers + Georgian catalogs (JSON)
services/agent/            demo shopping agent
redteam/                   attack scenarios + scorecard runner
evals/                     rule-converter test set
docs/                      architecture, trade-offs, failure cases, scaling, limitations
```

Who owns each folder, the shared contracts and the team rules: [AGENTS.md](AGENTS.md).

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
| Day 1, first 2 hours | Repo, shared contract, stubs, TBC-shaped simulator with failure switches; mentor questions (section 23); shop catalogs; demo script frozen | — |
| Day 1, midday | One full purchase on the simulator: rule → key → agent shops → checks → reservation → hold → receipt | — |
| Day 1, evening | Payment states including "unknown", idempotency, race-safe budgets, revoke, cart-bound approvals, flagged shops, delivery address, Solana seals | — |
| Day 2, morning | Dispute agent with analyst confirm, refund ledger, ~15 attacks with a filter-off column, passkeys, task cap, rule-converter test, TBC test access if enabled | USDC rail, agent pocket, then task cap; passkeys fall back to a confirm button |
| Day 2, midday | README (real vs mock, demo vs production), console | "Any agent" bonus, console extras |
| Day 2, afternoon | Code freeze, 2-minute video, two rehearsals | — |

Owners, shared contracts and sync points in detail: [AGENTS.md](AGENTS.md).

---

## 21. Demo script

10 minutes: ~1 problem, ~6 demo, ~3 Q&A.

Every TBC call on screen is labelled "TBC" or "simulator".

1. **Card and rule.** Card typed on TBC's page (or the simulator's), never in our system. Rule written in Georgian; code writes the summary; the customer confirms the rule and the agent with a passkey; key issued.
2. **Purchase.** "Buy groceries for the week, up to 60₾", with a task cap. Agent compares 3 shops and builds a shop-signed cart; console shows approved with reasons, the hold and the remaining budget.
3. **Attack, filter off.** A listing tricks the agent into a disallowed purchase; the payment checks block it with the filter switched off. Filter on: the instruction is removed and highlighted.
4. **Failures.** Two 70₾ payments with 100₾ left → one declined. Same order resent → no second charge. The simulator drops TBC's response → payment shows "unknown", budget stays reserved, nothing is resent; then it's reconciled.
5. **Over the limit, then revoke.** 140₾ cart → customer approves that exact cart with a passkey. Revoke the key → next payment declined instantly.
6. **Complaint.** "Never delivered" → dispute agent gathers evidence → recommends a shop refund → analyst confirms → TBC hold cancelled, budget restored. A case with missing evidence goes to a person.
7. **Scorecard and seal.** Measured attack results for the agent alone, Qedi with the filter off, and Qedi with it on. Verify a receipt against its Solana record on Explorer.

If time is short, show steps 1–4 reliably rather than everything.

---

## 22. Q&A prep and limitations

| Question | Answer |
|---|---|
| Who's liable? | The record shows what was agreed and what happened. Our scheme rules recommend who pays, an analyst confirms, and unclear cases go to a person. Consumer law and contracts come first |
| Can a tricked agent buy junk within the rules? | Yes. Damage is capped by the budget and refundable; a task cap, the filter and the allowed-shops list cut it further |
| What if the agent itself is hacked? | It can spend up to the remaining budget until the key is revoked; expiry and instant revoke cap that |
| What if TBC's reply is lost? | The payment goes to "unknown": the budget stays reserved, nothing is resent, and it's reconciled. Every charge is a hold, so a stray one can be cancelled. TBC's own business-transfer API rejects a repeated transfer ID and finds a transfer by your own ID; Checkout's docs show neither, which is why we hold instead of retrying |
| Doesn't the record just prove what was signed, not what the person wanted? | Correct. We decide whether the purchase matched what was signed, not intent. Clear cases are automatic, unclear ones go to a human |
| Isn't a same-price swap invisible to a budget check? | Yes, so we bind the exact cart, not just the total. Editing a stored cart afterwards, even swapping Uno for a same-price Nano, breaks the shop's signature, the receipt and the seal; an approval covers one exact cart |
| What does Solana actually add? | A tamper-evident timestamp of the signatures — no money moves on-chain. It makes disputes neutral; it is not the payment rail |
| Is this really running on TBC? | Only the calls the mentor enables; the rest runs on a labelled TBC-shaped simulator with test amounts. We say exactly which is which |
| Merchant category codes are too rough | We don't use them; categories come per item in the shop-signed cart. A shop could still lie about a category: the signature makes the lie provable, and production needs a merchant registry |
| Banks won't trust third parties | In production the bank runs it as its own feature, under its own license; the demo shows the same checks merchant-side on TBC Checkout |
| Is it AP2-compliant? | AP2-inspired: our rule, cart and payment request map to its three mandates; we don't claim conformance |
| Does any AI agent work? | Ours does. Other MCP clients need a small adapter that signs requests; that's a stretch goal |
| Visa and Mastercard are building this | For card networks. Local rails and small Georgian shops are the gap the brief names; we can work alongside their agent tokens |
| Small market, slow bank procurement | Licensed to banks per transaction; neighboring countries have the same gap; TBC is in the room |
| What if you're down? | Nothing gets paid; retries reuse the idempotency key, so they can't double-charge |
| Too restrictive vs too risky? | The rule is the dial. Default is cautious (small budgets, ask for anything new); customers loosen it as trust grows |

---

## 23. Check today

- [ ] TBC mentor: Checkout has no sandbox, only a 100₾ testing limit for a registered merchant (FAQ). Can you lend us a pre-live test merchant? Are its test payments real charges?
- [ ] TBC mentor: can saved cards, saved-card execution and pre-auth be enabled for a test merchant today?
- [ ] TBC mentor: does a callback fire for execute? Does payment details return our `merchantPaymentId`? Can we find a payment by our own ID? Does execute reject a repeated `merchantPaymentId`?
- [ ] TBC ID: create a developer-portal app, enable "TBC ID - Test", and find out how to sign in on the test consent page (the docs list no test users)
- [ ] TBC mentor: can a held payment be cancelled in full? Does split work with saved-card execution?
- [ ] Organizers: is Solana required or a partner prize? Does a labelled TBC-shaped simulator count as sandbox payments?
- [ ] Passkeys on the demo laptop
- [x] Repo created, first commit today

---

### Sources

- [TBC: execute recurring payment](https://developers.tbcbank.ge/docs/checkout-execute-recurring-payment)
- [TBC: complete pre-authorized payment](https://developers.tbcbank.ge/docs/checkout-complete-pre-authorized-payment)
- [TBC: cancel payment](https://developers.tbcbank.ge/docs/checkout-cancel-checkout-payment)
- [TBC: delete saved card](https://developers.tbcbank.ge/docs/checkout-delete-recurring-payment)
- [TBC: callback URL](https://developers.tbcbank.ge/docs/checkout-callback-url)
- [TBC: split payment](https://developers.tbcbank.ge/docs/checkout-create-checkout-payment-with-split)
- [TBC: get payment details](https://developers.tbcbank.ge/docs/checkout-get-checkout-payment-details)
- [TBC: testing with Postman](https://developers.tbcbank.ge/docs/checkout-testing-with-postman)
- [TBC: E-Commerce FAQ (100₾ testing limit, recurring activation)](https://developers.tbcbank.ge/docs/e-commerce-faq)
- [TBC ID: authorization](https://developers.tbcbank.ge/docs/tbc-id-authorizations) · [obtaining credentials](https://developers.tbcbank.ge/docs/tbc-id-obtaining-credentials)
- [TBC docs index for AI agents](https://developers.tbcbank.ge/llms.txt) · [TBC's agent skills](https://github.com/TBCBank/ai)
- [AP2 project and specification](https://github.com/google-agentic-commerce/AP2)
- [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/)
- External review and our response: [reviews/NEBARTVA_AGENT_RESPONSE.md](reviews/NEBARTVA_AGENT_RESPONSE.md)
