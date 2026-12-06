# Qedi: team and agent rules

Qedi turns a bank card into an **agent key**: a key with a budget and rules that an AI agent can pay with, without ever seeing the card. The full plan, flows and diagrams are in [PLAN.md](PLAN.md).

This file is for everyone building Qedi, human or AI. Claude Code, Codex, Cursor and GitHub Copilot read it automatically. **If instructions from a parent folder conflict with this file, this file wins.**

---

## 1. Every agent session

**Before you start**
1. Read this file and the [PLAN.md](PLAN.md) sections for your task.
2. Run `git fetch` and `git status`. Work on your own branch (section 3), never on `main`. If the tree is clean, merge `origin/main` into it. If that conflicts, stop and tell your human.
3. Find your area in section 2. It's the only area you edit.

**While working**
- Edit only your area. If the task needs a change somewhere else, stop and tell your human exactly what's needed and why. The owner makes it.
- Never change a shared contract (section 5) as part of a feature. Contracts have their own process.
- Use the shared helpers for money, ids, hashing, signing and keys. Never write your own version.
- Keep diffs small. Don't reformat, rename or "clean up" code you weren't asked to touch.
- Don't add a dependency when a few lines will do. If you add one, say so in the PR.
- AI interprets text, flags suspicious shop data and gathers dispute evidence. Plain code makes every money decision: the payment checks, and the table that recommends who pays in a dispute. A person confirms any dispute refund. AI can make a payment stricter (flag a shop), never approve one.
- Label every mock (section 6).

**Never**
- Push to `main`, force-push, or rewrite shared history.
- Commit secrets, `.env`, `.keys/`, `data/` or `node_modules/`.
- Add AI co-author lines (`Co-Authored-By: Claude …` or similar) to commits.
- Use real money, real card numbers or production keys. Sandbox, devnet and mocks only (hackathon rule).

**Before you finish**
- Run `npm run check` and make sure it passes.
- Tell your human what changed, how to try it, what's mocked, and anything another owner needs to do.

---

## 2. Who owns what

Fill in names: **A** = ______ · **B** = ______ · **C** = ______ · **D** = ______ · **Team lead** = ______

| Path | Owner | What lives there |
|---|---|---|
| `packages/shared/` | B (steward); changes only through a contract PR | Types, reason codes, state transitions, `canonical()`, hashing, signing, money, ids, key loading, ports |
| `services/bank/` | B | HTTP API, MCP server for agents, keys, rules, budgets and ledger, payment checks, approvals, receipts, audit log, SQLite |
| `services/bank/src/ai/` | A | Rule converter, shop-data classifier, dispute agent (prompts and Claude calls) |
| `services/bank/src/rails/` | C | TBC adapter, payment state machine and reconciliation, mock TBC server, TBC callback handler, Solana sealer, USDC allowance |
| `services/shops/` | A | 3 shop MCP servers, Georgian catalogs, demo admin routes |
| `services/agent/` | A | Demo shopping agent (MCP client + Claude tool loop) |
| `apps/web/` | D | Customer app (`/`) and bank console (`/console`) |
| `redteam/` | D | Attack scenarios and scorecard runner |
| `evals/` | A | Rule-converter test set and runner |
| `README.md`, `docs/` | D (everyone adds) | Architecture, real vs mock, demo vs production, trade-offs, limitations |
| `PLAN.md`, `AGENTS.md`, `reviews/` | Team lead | The plan, these rules, external reviews |

B mounts routes and C implements their handlers where the two meet (for example `POST /tbc/callback`).

---

## 3. Git workflow

- `main` always runs. Every merge keeps `npm run dev` working end to end.
- One branch per task: `<name>/<topic>`, for example `nika/budget-check`. Merge within a few hours.
- Open a **draft PR early** so the team can see what's in progress.
- Before merging: merge the latest `origin/main` into your branch, check that `npm run check` passes, and try the change once with `npm run dev`.
- Then squash-merge your own PR. Contract PRs need one approval first (section 5).
- Commit messages: `<area>: <what changed>`, for example `bank: hold budget in one transaction`. Areas: `shared`, `bank`, `ai`, `rails`, `shops`, `agent`, `web`, `redteam`, `evals`, `docs`, `contract`.
- No AI co-author lines.
- Merge `origin/main` into your branch at least every hour. Merge, don't rebase, so nobody ever needs to force-push.
- After the freeze (section 4): bug fixes only, announced in the team chat first.

**Post in the team chat when you:**
- change a contract, add an env var, or add a dependency
- merge something others are waiting on
- are blocked for more than 20 minutes

---

## 4. Sync points

**Stubs first.** In the first two hours every owner ships their interface returning fake but contract-valid data, so nobody waits on anyone. Real logic then replaces the stubs without changing the contract.

| When | Merged on `main` by then |
|---|---|
| Start + 1h | Scaffold: workspaces, scripts, `packages/shared` with the contracts below (B) |
| Start + 2h | Every service starts and answers with stubs; `npm run dev` runs everything; mock TBC is up with its failure switches |
| Day 1 midday | One full purchase through real code on mock TBC: rule (a confirm button is fine) → key → agent → checks → reservation → hold → receipt |
| Day 1 evening | Payment states including `unknown`, idempotency conflicts, race-safe budgets, revoke, cart-bound approvals, flagged shops, delivery address check, Solana seals |
| Day 2 morning | Disputes with analyst confirm, refund ledger, ~15 red-team cases with a filter-off column, passkeys, task cap, rule-converter eval, TBC test access if the mentor enables it |
| Day 2 midday | README with the real-vs-mock and demo-vs-production tables, console polish |
| Day 2 afternoon | **Freeze.** Bug fixes only, then video and rehearsals |

**Cut order if behind:** TBC ID sign-in, USDC rail, agent pocket, any-agent signing adapter, rate limits beyond the basics, multi-key limits, shop key rotation, console extras, task cap, passkeys (fall back to a confirm button).

---

## 5. Contracts

These are the agreements between parts. B copies them into `packages/shared` in the scaffold PR. After that, the code is the source of truth, and a contract PR updates both the code and this section, so every agent keeps seeing the current version.

**Changing a contract**
1. Open a PR titled `contract: …` that changes only `packages/shared`, this section and, if needed, `.env.example`.
2. Post it in the team chat. One owner of an affected part approves.
3. Merge. Everyone merges `origin/main` into their branch.

Agents: never edit `packages/shared` inside a feature task. If you need a change, stop and tell your human what and why.

### The payment invariant

No new charge without a valid, current authorization, a uniquely bound cart and an atomic reservation. An uncertain outcome from TBC is never treated as a failure in order to retry or free the budget. Every payment change is checked against this.

### Ports

| Service | Port | Paths |
|---|---|---|
| Web (customer app + console) | 5173 | `/`, `/console` |
| Bank layer | 4000 | `/api/*` for the web app, `/mcp` for agents, `/tbc/callback`, `/shop-events` |
| Shop A, B, C | 4101, 4102, 4103 | `/mcp` for the bank layer, `/admin/*` for demo buttons |
| Demo agent | 4200 | `/identity`, `/key`, `/chat` |
| Mock TBC | 4300 | Same paths as TBC: `/v1/tpay/*`. `POST /admin/next` sets the next outcome: `ok`, `decline`, `drop` (charge happens, response lost), `duplicate_callback` |

Ports and service URLs are constants in `packages/shared`, not env vars. The web app reaches the bank and the agent through Vite's dev proxy (`/api` → `:4000`, `/agent` → `:4200`), so no service needs CORS and passkeys see a single origin, `http://localhost:5173`.

### Conventions

- **Money:** integers in tetri, named `*_tetri` (1₾ = 100 tetri). Never floats. Convert to TBC's format only inside the TBC adapter. USDC in base units (6 decimals), named `*_usdc_units`.
- **Ids:** `newId(prefix)` → `<prefix>_<uuid>`. Prefixes: `rule`, `key`, `agent`, `cart`, `pay`, `appr`, `rcpt`, `disp`, `evt`. Fixed ids: shops `shop_a`, `shop_b`, `shop_c`; demo agent `agent_demo`; the one demo customer `cus_demo` (signs in with a labelled demo button or a passkey; the optional TBC ID test sign-in in PLAN.md §6 maps to it), whose delivery address is `addr_demo_home`.
- **TBC ids:** every execute sends our `pay_…` id as `merchantPaymentId`. We store TBC's `payId` once we have it.
- **Time:** ISO 8601 UTC strings. Budget periods are calendar weeks (from Monday) or months in Tbilisi time.
- **Hashing:** everything hashed or signed goes through `canonical(value)` (keys sorted recursively, no whitespace, `undefined` dropped). Hash = `sha256Hex(canonical(value))`.
- **Signatures:** Ed25519 over `canonical({ domain, payload })`, base64url, wrapped in `Signed<T>` (below). The domain stops a signature made for one kind of record being passed off as another. Use `sign()` and `verify()` from shared; `verify()` rejects unknown domains.
- **Customer confirmations:** WebAuthn passkeys, never Ed25519. See `RuleGrant`, `ApprovalGrant` and the challenge format below.
- **Keys:** `npm run keys` writes dev keypairs to `.keys/` for `bank`, `shop_a`, `shop_b`, `shop_c`, `agent_demo`, plus a Solana devnet keypair for the sealer. Read them only with `loadKeys(id)` from shared.
- **Agent auth:** the agent sends its key secret as `Authorization: Bearer agk_…` on the MCP connection, and signs every payment request with its own Ed25519 key.
- **Errors:** HTTP errors return `{ "error": { "code", "message" } }`. MCP tool errors set `isError: true` with that same JSON as text. A declined payment is a normal `Decision`, not an error.
- **Env vars:** names live in `.env.example`. Add new ones there in the same PR.

### Types

```ts
type Tetri = number; // integer, 1₾ = 100 tetri

type Domain = "qedi/cart/v1" | "qedi/payment-request/v1" | "qedi/receipt/v1" | "qedi/delivery/v1";
interface Signed<T> { domain: Domain; payload: T; signer: string; sig: string } // signer: "bank", "shop_a", "agent_demo", …

type Category = "food" | "pharmacy" | "household" | "electronics" | "other";

interface Rule {
  id: string;                          // rule_…
  customer_id: string;                 // "cus_demo"
  funding:
    | { kind: "tbc_saved_card"; rec_id: string; masked: string }
    | { kind: "solana_allowance"; owner: string; mint: string };   // optional rail
  total_budget_tetri?: Tetri;
  period?: { kind: "week" | "month"; budget_tetri: Tetri };
  per_order_max_tetri?: Tetri;
  categories: Category[];              // allowed categories
  category_budgets_tetri?: Partial<Record<Category, Tetri>>;  // per period if set, else for the whole rule
  shops: string[];                     // allowed shop ids
  expires_at: string;                  // default: 30 days after creation
  over_limit: "ask" | "decline";
  created_at: string;
}
// MVP: one active rule, one key and one saved card per customer, so per-key budgets are per-card budgets.

// Confirmed with one passkey prompt at setup: the rule and the agent it's for.
interface RuleGrant { rule: Rule; agent_id: string; agent_public_key: string }

// Confirmed with a passkey for one over-limit payment. Single use; expires with the cart.
interface ApprovalGrant { cart_hash: string; rule_hash: string; key_id: string; amount_tetri: Tetri; expires_at: string }

// Passkey challenge for either grant. Issued by the bank, single use, valid 5 minutes:
//   sha256Hex(canonical({ purpose: "rule" | "approval", hash: sha256Hex(canonical(grant)), customer_id, nonce, expires_at }))

interface AgentKey {
  id: string;                          // key_…
  rule_id: string;
  agent_id: string;
  agent_public_key: string;            // base64url Ed25519
  status: "active" | "revoked";
  // The secret (agk_…) is shown once and stored only as a SHA-256 hash.
}

// Optional cap for one task, set by the customer in the customer app (never by the agent). Narrows the rule, so no passkey.
interface TaskCap { key_id: string; max_tetri: Tetri; categories?: Category[]; expires_at: string }

interface Product {
  product_id: string; name: string; category: Category;
  price_tetri: Tetri; in_stock: boolean;
  description: string;                 // untrusted shop text
}

interface CartItem {
  product_id: string; name: string; category: Category;
  qty: number;                         // integer, 1–99
  unit_price_tetri: Tetri;             // > 0
}

interface Cart {
  id: string;                          // cart_…
  shop_id: string;
  items: CartItem[];
  fees_tetri: Tetri;
  total_tetri: Tetri;                  // sum of qty × unit price, plus fees
  currency: "GEL";
  delivery_ref: string;                // the customer's address id, passed to the shop by the bank, never by the agent
  expires_at: string;                  // about 10 minutes after creation
}

interface PaymentRequest {
  cart: Signed<Cart>;                  // signed by the shop
  idempotency_key: string;             // same key + same request → same Decision; same key + different request → IDEMPOTENCY_CONFLICT
  agent_id: string;
  ts: string;                          // older than 5 minutes → STALE_REQUEST
}
// request_payment takes Signed<PaymentRequest>, signed by the agent.

type ReasonCode =
  // hard: always decline, never overridable
  | "KEY_UNKNOWN" | "KEY_REVOKED" | "KEY_EXPIRED" | "BAD_AGENT_SIGNATURE" | "STALE_REQUEST"
  | "BAD_CART_SIGNATURE" | "CART_EXPIRED" | "CART_ALREADY_USED"
  | "INVALID_CART"                     // quantity, price, currency or unknown product
  | "AMOUNT_MISMATCH"                  // cart total ≠ items + fees
  | "DELIVERY_MISMATCH"                // delivery_ref isn't the customer's
  | "IDEMPOTENCY_CONFLICT"
  | "SHOP_FLAGGED"                     // an analyst can clear a false flag in the console
  | "APPROVAL_PENDING"                 // this key already has an approval waiting
  | "CUSTOMER_DECLINED" | "PAYMENT_DECLINED" | "INTERNAL"
  // flexible: ask the customer when rule.over_limit is "ask", otherwise decline
  | "SHOP_NOT_ALLOWED" | "CATEGORY_NOT_ALLOWED" | "OVER_TASK_BUDGET"
  | "OVER_PER_ORDER" | "OVER_PERIOD_BUDGET" | "OVER_CATEGORY_BUDGET" | "OVER_TOTAL_BUDGET";

type PaymentState =
  | "pending_approval" | "reserved" | "submitting" | "unknown"
  | "held" | "captured" | "released" | "refunded" | "declined";
// Allowed transitions; anything else is an error and an audit event:
//   (new)            → pending_approval | reserved | declined
//   pending_approval → reserved | declined          (approved with checks re-run | refused or cart expired)
//   reserved         → submitting | released        (released: key revoked before sending)
//   submitting       → held | declined | unknown    (unknown: timeout, 5xx or crash after sending)
//   unknown          → held | declined              (reconciled by callback + details, or by an analyst)
//   held             → captured | released          (capture may be less than the hold)
//   captured         → refunded
//   refunded         → refunded                     (more partial refunds, up to the captured amount)
// Only a definite failure releases budget. "unknown" keeps the reservation and is never retried automatically.

interface Decision {
  payment_id: string;                  // pay_…, created for every request
  status: "approved" | "pending_approval" | "declined" | "unknown";   // unknown: don't retry; poll get_payment_status
  reasons: ReasonCode[];               // empty when approved
  approval_id?: string;                // appr_…, when pending
}

interface Receipt {
  id: string;                          // rcpt_…
  seq: number;                         // +1 per receipt, so a missing receipt shows up once sealed
  payment_id: string;
  rule_hash: string;
  cart_hash: string;
  approval_id?: string;                // when the customer approved an over-limit payment
  amount_tetri: Tetri;
  refunded_tetri?: Tetri;              // running total once refunds start
  state: PaymentState;
  tbc_pay_id?: string;
  at: string;
}
// Stored as Signed<Receipt>, signed by "bank". A new receipt for every state change; receipts are never edited.
// Seals come later, so a receipt holds no Solana tx: GET /api/receipts/:id/verify returns the proof.

interface DeliveryEvent {
  payment_id: string; shop_id: string;
  kind: "delivered" | "failed" | "wrong_item";
  at: string; note?: string;
}
// Sent by shops as Signed<DeliveryEvent>. Simulated in the demo, and labelled so in the UI.

interface DisputeDecision {
  id: string;                          // disp_…
  payment_id: string;
  outcome: "customer_purchase" | "shop_refunds" | "operator_error" | "human_review";
  // operator_error: an out-of-rule payment went through without approval, so our checks failed and Qedi refunds.
  // Missing or contradictory evidence → human_review.
  status: "recommended" | "confirmed" | "rejected";   // the agent recommends; an analyst confirms before any refund runs
  reasoning: string;
  evidence: string[];                  // ids and hashes: rule, cart, receipts, delivery events, seal
}

interface AuditEvent {
  id: string; at: string;              // evt_…
  kind: "rule.created" | "key.issued" | "key.revoked" | "card.removed" | "task.set"
      | "filter.flagged" | "shop.unflagged" | "payment.decided" | "payment.state"
      | "approval.requested" | "approval.answered" | "dispute.recommended" | "dispute.confirmed" | "seal.written"
      | "session.started" | "session.ended" | "passkey.added";   // customer sign-in and passkey registration
  subject_id: string;                  // the rule_/key_/pay_/appr_/disp_ id it's about; the customer id for sessions and passkeys
  reasons?: ReasonCode[];
  data?: Record<string, unknown>;      // allowlisted fields only: never secrets, full rec_id or raw assertions
}
```

### Bank MCP tools (for agents, at `:4000/mcp`)

| Tool | Input | Output |
|---|---|---|
| `get_my_limits` | none | `{ summary, remaining, shops, expires_at, task? }`, remaining amounts in tetri |
| `search_products` | `{ query, category?, max_price_tetri? }` | `{ results: [{ shop_id, product_id, name, category, price_tetri, in_stock, untrusted_text }] }`, allowed and unflagged shops only, filtered |
| `create_cart` | `{ shop_id, items: [{ product_id, qty }] }` | `Signed<Cart>`. The bank adds the customer's `delivery_ref`; the agent can't set one |
| `request_payment` | `Signed<PaymentRequest>` | `Decision`. On `unknown`, don't retry; poll `get_payment_status` |
| `get_payment_status` | `{ payment_id }` | `{ payment_id, state, reasons }` |

### Shop MCP tools (UCP-style; only the bank layer calls these)

| Tool | Input | Output |
|---|---|---|
| `search_products` | `{ query, category? }` | `{ results: Product[] }` |
| `get_product` | `{ product_id }` | `Product` |
| `create_checkout` | `{ items: [{ product_id, qty }], delivery_ref }` | `Signed<Cart>` |
| `place_order` | `{ cart_id, payment_id }` | `{ ok }`, called by the bank after the hold |
| `get_order` | `{ payment_id }` | `{ status, events: DeliveryEvent[] }` |

Demo buttons: `POST /admin/orders/:payment_id/deliver`, `/fail` or `/wrong-item` on a shop makes it send `Signed<DeliveryEvent>` to the bank's `POST /shop-events`.

### Bank HTTP API (for the web app, at `:4000`)

| Route | Body | Returns |
|---|---|---|
| `POST /api/cards/save` | none | `{ approval_url }` (TBC's page, or the mock's) |
| `GET /api/cards` | none | `[{ rec_id, masked }]` (`rec_id` masked too) |
| `POST /api/cards/:rec_id/remove` | none | `{ ok, stopped_keys }`: deletes the card at TBC; every key on it stops |
| `POST /api/rules/draft` | `{ text }` | `{ rule, summary, rule_hash }` or `{ needs_clarification: question }` |
| `POST /api/rules` | `{ rule, agent_id, agent_public_key, assertion }` | `{ rule_id, key_id, secret }`: creates the rule and its one key; the secret is shown once |
| `GET /api/rules` | none | rules with remaining budgets |
| `POST /api/keys/:id/revoke` | none | `{ ok, held_payment_ids }`: unsent reservations are released; held ones are listed so the customer can cancel them |
| `POST /api/tasks` | `{ max_tetri, categories?, expires_at }` | `{ ok }` (P1) |
| `GET /api/approvals` | none | pending approvals |
| `POST /api/approvals/:id` | `{ approve, assertion? }` | `Decision` |
| `GET /api/payments` | none | payments with state and receipts |
| `POST /api/payments/:id/cancel` | none | `{ state }`: cancels a hold |
| `POST /api/payments/:id/reconcile` | `{ outcome: "held" or "declined", tbc_pay_id? }` | `{ state }`: an analyst resolves an `unknown` payment |
| `POST /api/disputes` | `{ payment_id, text }` | `DisputeDecision` with status `recommended` |
| `POST /api/disputes/:id/confirm` | `{ confirm }` | `DisputeDecision`; refunds run only on confirm |
| `POST /api/shops/:id/unflag` | none | `{ ok }`: an analyst clears a false flag |
| `GET /api/receipts/:id/verify` | none | `{ ok, merkle_root, solana_tx, seal: "pending" or "finalized" }` |
| `GET /api/events` | none | Server-sent events stream of `AuditEvent` (console feed) |
| `POST /api/webauthn/register/options`, `POST /api/webauthn/register/verify` | WebAuthn | passkey registration: needs a sign-in in the last 5 minutes, and a passkey sign-in once the customer has a passkey; otherwise 401 `REAUTH_REQUIRED` |
| `POST /api/webauthn/sign/options` | `{ purpose, hash }` | WebAuthn options carrying the challenge format above |
| `GET /api/session` | none | `{ signed_in: false }` or `{ signed_in: true, customer_id, method: "demo" or "passkey", fresh_until, passkeys }` |
| `POST /api/session/demo` | none | the session, as above: signs in `cus_demo` (MOCK: stands in for the bank's sign-in) |
| `POST /api/webauthn/login/options` | none | WebAuthn sign-in options: no `allowCredentials`, user verification required, a single-use challenge valid 5 minutes |
| `POST /api/webauthn/login/verify` | the WebAuthn authentication response | the session, as above: signs in the customer the passkey belongs to |
| `POST /api/session/signout` | none | `{ ok }` |

**Sessions.** A sign-in sets an HttpOnly, SameSite=Strict cookie holding a random token; the bank stores only its SHA-256, and a session lasts 12 hours. Every `/api/*` route needs a session and answers 401 `SIGN_IN_REQUIRED` without one, except signing in and out, the console's routes (it has no sign-in yet) and the simulator's demo controls. A POST to `/api/*` that carries an `Origin` other than `http://localhost:5173` gets 403 `ORIGIN_NOT_ALLOWED`. One with no `Origin` isn't checked, so this stops browser pages on other origins, not local scripts.

`assertion` is the WebAuthn authentication response to that challenge. The bank checks origin `http://localhost:5173`, RP ID `localhost` and the user-verified flag, and stores the assertion with the summary it showed.

In `/api/rules/draft` the AI only drafts `rule`. Code validates it and writes `summary`, so the customer reads exactly what gets enforced. `POST /api/rules` recomputes the summary from the rule before storing it.

### Demo agent HTTP (at `:4200`)

| Route | Body | Returns |
|---|---|---|
| `GET /identity` | none | `{ agent_id, public_key }`: the customer app fetches this before the passkey prompt |
| `POST /key` | `{ key_id, secret }` | `{ ok }`: the customer app hands the key to the agent |
| `POST /chat` | `{ message }` | Server-sent events: `{ type: "step" or "decision" or "done" or "error", text, data? }` |

---

## 6. Build conventions

**Stack (fixed; don't swap pieces)**
- Node 22, TypeScript, ES modules, npm workspaces (not pnpm or yarn)
- HTTP: Fastify. Database: SQLite via `better-sqlite3`, in the bank layer only (`data/qedi.db`)
- MCP: `@modelcontextprotocol/sdk` with the Streamable HTTP transport at `/mcp`
- Claude: `@anthropic-ai/sdk` (section 7). Schemas: `zod`
- Crypto: Node's built-in `crypto` (Ed25519, SHA-256). Passkeys: `@simplewebauthn/server` and `@simplewebauthn/browser`
- Solana: `@solana/web3.js` and `@solana/spl-token`, devnet only
- Web: React + Vite
- Run TypeScript with `tsx`. Tests with `node:test` (`tsx --test`). The root `dev` script uses `concurrently`

**Scripts** (at the root, created in the scaffold PR)

| Command | What it does |
|---|---|
| `npm run dev` | Starts web, bank, shops, agent and mock TBC |
| `npm run dev -w services/bank` | Starts one workspace |
| `npm run check` | Typecheck and tests in every workspace |
| `npm run keys` | Creates dev keypairs in `.keys/` |
| `npm run redteam` | Runs the attack suite and prints the scorecard |
| `npm run eval` | Runs the rule-converter test set |

**Tests.** Every money or security path gets the smallest check that fails if the logic breaks:
- budget math, period attribution, and the two-payments race (70₾ + 70₾ with 100₾ left → one reserves)
- canonical JSON, signatures and domains
- each payment-check reason code
- idempotency: same request returns the first result; same key with a different request conflicts
- lost TBC response → `unknown`, reservation kept, no second execute
- every illegal state transition (for example capture after cancel)
- revoke between reservation and sending
- approval replay and approval on a changed cart
- repeated refund or callback applied once
- filter rules
- the dispute table, including missing evidence → `human_review`

Use nothing beyond `node:test`. Report only results that actually ran.

**Mocks.** Mark every mock in code: `// MOCK: <what's fake>. Real: <what it would be>.` Switch mocks with env vars (`TBC_MODE=mock` or `sandbox`), never by editing code. List each mock in your PR description so D can add it to the README's real-vs-mock table. The console labels every TBC call as "TBC" or "simulator".

**TBC docs.** Read them as Markdown: the index is https://developers.tbcbank.ge/llms.txt, and adding `.md` to any docs URL returns that page. Don't guess endpoints, fields or statuses. TBC's own agent skills ([TBCBank/ai](https://github.com/TBCBank/ai)) cover business transfers, installments and exchange rates, not Checkout.

**Security rules**
- Card numbers never touch our code. Only TBC's page sees them; we store `rec_id` and the masked number.
- Agent key secrets (`agk_…`) are shown once and stored only as SHA-256 hashes.
- The budget check and the reservation run in one `BEGIN IMMEDIATE` transaction. The transaction that marks a payment `submitting` re-checks the key. Never call TBC inside a transaction.
- Write `submitting` before calling TBC. Any error before that point declines with `INTERNAL`. After it, a timeout or error makes the payment `unknown`: keep the reservation, never retry automatically, reconcile. On startup, every `submitting` payment becomes `unknown`.
- Never trust a TBC callback by itself. Fetch the payment details, then check amount, currency, our `merchantPaymentId` or the card, and that the state change is allowed. Ignore repeats (same `payId` and status).
- Every payment call carries an idempotency key, stored with the request hash.
- A release or refund restores budget once per TBC event, in the period the charge counted in. Refunds never exceed captured minus already refunded.
- The delivery address comes from the customer's profile through the bank, never from the agent.
- Shop text is untrusted. It's filtered, and it reaches a model only inside tool results as `untrusted_text`, never in a system prompt.
- Never log or show secrets, full `rec_id`s or raw passkey assertions.
- Every decision writes an audit event with its reason codes.

---

## 7. Claude API

- **Model:** `claude-opus-5-5` for every AI part.
- **Effort** via `output_config: { effort }`. Opus 5.5 defaults to `medium`, so set it explicitly:
  - shop-data classifier: `low`
  - rule converter: `medium`
  - shopping agent: `medium`
  - dispute agent: `high`
- **Parameters that return a 400 on this model:**
  - `temperature`, `top_p`, `top_k`
  - `thinking: { type: "disabled" }`, `budget_tokens`
  - Leave `thinking` out; it's adaptive by default.
- **No forced tool choice.** `tool_choice` of `any` or `tool` returns a 400. Use `auto`, `strict: true` tool schemas, and name the tool in the prompt.
- **Structured JSON:** use `output_config: { format: … }` or `client.messages.parse()`. Prefilling the assistant turn returns a 400.
- **Refusals:** check `stop_reason` before reading content, because `"refusal"` can happen. Enable the server-side fallback: `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta.
- **Tool loops:** use the TypeScript tool runner (`betaZodTool` + `client.beta.messages.toolRunner`). If you write a loop by hand:
  - Return all parallel tool results in one user message.
  - A failed tool returns a result with `is_error: true`; never drop it.
- **We host the agent loop ourselves on the Messages API**, because the bank layer and shops run on localhost.
  - The demo agent is an MCP client of the bank layer and maps MCP tools to Claude tools itself.
  - Don't use the API's MCP connector: Anthropic's servers can't reach localhost.
- **`max_tokens`:** about 16000 for non-streaming calls. Stream anything long.
- **Prompts** live in `.md` files next to the code that uses them, so others can review them.
- **Auth:** run `ant auth login` (a Claude Console account), or set `ANTHROPIC_API_KEY` in `.env`.
  - If Claude Code warns that its own `/login` is expiring or has ended, run `/login` first.
  - Otherwise Claude Code can switch to the `ant` sign-in without asking, which sends the conversation to the Console organization and bills it.

---

## 8. UI (`apps/web`)

- Calm and bank-like: plenty of space, one restrained accent colour, and space rather than lines or boxes to separate things.
- No neon, glows or purple-to-blue gradients. No generic "AI dashboard" look. No neobrutalism.
- Show what the user is working on and hide the rest until asked for. Don't show the same information twice.
- Use a real display font for headings, and fonts that cover Georgian (for example Noto Sans/Serif Georgian or FiraGO).
- UI text is Georgian first, unless the team decides otherwise. Keep all strings in one file.
- No real bank's name, logo or colours. The app presents itself as "your bank".
- Say "confirm with your passkey", never "your fingerprint signs".
- Show the team lead 2–3 quick layout directions before polishing one.

---

## 9. Definition of done

- [ ] Works end to end in your area with `npm run dev`
- [ ] `npm run check` passes
- [ ] Uses the contracts unchanged, or the contract PR merged first
- [ ] Money and security logic has its runnable check
- [ ] Respects the payment invariant (section 5)
- [ ] Mocks are labeled in code and listed in the PR
- [ ] Decisions write audit events with reason codes
- [ ] No secrets, `.keys/` or `data/` in the diff
- [ ] PR description says what changed, how to try it, and what's mocked

---

## 10. For humans

- Fill in the names in section 2.
- Start each agent session with your role letter, one task from section 4, and "follow AGENTS.md".
- If your clone sits inside a folder that has its own `AGENTS.md` or `CLAUDE.md` (your home folder, say), your agent loads those too. This file wins on conflicts, but cloning somewhere clean avoids the confusion.
