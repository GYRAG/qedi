# Payment engine and TBC rail (`services/bank/src/rails`)

Owner: C (Aleksandre). This folder executes an **already authorized** payment against the
payment provider and records what really happened: hold, capture, release, refund,
reconciliation. It decides nothing about spending authority. That belongs to the bank's
authorization core (owner B), which the engine asks before every dispatch.

Status on 2026-12-05: the engine, the TBC Checkout adapter and a local TBC-shaped simulator
work and are tested. The authorization core, the shop service and `packages/shared` are not on
`main` yet, so the end-to-end slice uses three **labelled fixtures** (see "Real, simulator,
fixture"). Nothing here has been run against any TBC environment.

## Run it (PowerShell, from the repository root)

No `npm install` is needed: this folder uses only Node 22 built-ins (`node:sqlite`,
`node:test`, `node:http`, `fetch`, type stripping for `.mts`). Tested on Node v22.23.5, Windows 11.

```powershell
node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts
```

```powershell
node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts --recovery
```

```powershell
node --disable-warning=ExperimentalWarning services/bank/src/rails/demo.mts --json
```

```powershell
node --disable-warning=ExperimentalWarning --test "services/bank/src/rails/*.test.mts"
```

```powershell
node --disable-warning=ExperimentalWarning services/bank/src/rails/bench.mts
```

```powershell
node services/bank/src/rails/mock-tbc-server.mts
```

- `demo.mts` reproduces the acceptance scenario and checks itself (exit code 1 on any failed
  check). `--recovery` adds a lost provider response. `--json` prints the order views a
  frontend would read.
- `mock-tbc-server.mts` is the simulator as its own process on `127.0.0.1:4300` for `npm run dev`.
- The flag only hides Node's "SQLite is an experimental feature" warning.

Type check (no TypeScript is installed in the repository yet; this is what was run, from a
scratch folder with `typescript@7` and `@types/node@22`): `tsc --noEmit` with `strict`,
`module: nodenext`, `allowImportingTsExtensions`, `erasableSyntaxOnly`,
`verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `noUnusedLocals`. The scaffold's tsconfig
needs `allowImportingTsExtensions` + `noEmit` because imports name `.mts` files.

## Call path and trust boundary

```
customer permission      rule + agent key (+ a one-time exception)        core   (fixture here)
merchant quote           Signed<Cart>: exact items, delivery fee, total    shop   (fixture here)
authorization decision   checks + budget reservation, one transaction      core   (fixture here)
        |  Command { operationId, paymentId, cartId, cartHash, merchantId, currency, action, amountTetri }
        v
payment engine           asks the core again inside its own transaction    rails  (real)
        |                (PaymentAuthority.claimHold / claimFollowUp), stores the operation,
        |                commits, and only then calls the provider
        v
provider                 TbcClient -> simulator (TBC_MODE=mock)            rails  (real adapter, simulated bank)
        |
        v
verified result          the provider's own record (payment details) is read and matched on
        |                payment reference, amount and currency before any state changes
        v
receipt / audit event    PaymentAuthority.onOperation (core writes its ledger and receipt)
                         + rail_events outbox for the console feed
```

**Who may call the engine.** `PaymentEngine` is an internal module. This folder exposes no
HTTP route that accepts a payment command, and the bank service must not add one that passes
a browser's, a model's or a shop's body to `engine.apply()`. The caller that must enforce
authorization is the bank's authorization core. The engine still does not believe that caller:

- `apply()` reads exactly eight fields of a command. `authorized: true`, an invented
  `approval_id` or any free text attached to it is dropped before anything else happens.
- Before recording a hold the engine calls `authority.claimHold(paymentId)` and compares the
  returned grant with the command field by field: cart id, cart hash, merchant, currency,
  amount. Any difference is `AUTHORIZATION_MISMATCH`; no grant is `NOT_AUTHORIZED`. A changed
  cart has a different hash, so it needs its own decision.
- The claim runs inside the engine's `BEGIN IMMEDIATE` transaction, so the key status and the
  expiry are re-checked in the same transaction that marks the payment `submitting`.
- Capture, release and refund are claimed the same way (`claimFollowUp`). A refund needs the
  core's record that an analyst (or whoever the team's contract authorizes) confirmed this
  payment and this amount. A model's recommendation is not a claim the engine can see.
- The two HTTP-facing helpers in `http-handlers.mts` cannot move money: the TBC callback is a
  hint that triggers a read of the provider's record; analyst reconciliation only closes an
  operation that is already in doubt, and "held" is accepted only against a matching record.
  Authenticating the analyst is the bank service's job; the engine records the id it is given.

**One ledger per fact.**

| Fact | Owner | Where |
|---|---|---|
| Rules, keys, budgets, reservations, one-time approvals, refund confirmations, receipts, audit log | core (B) | the core's tables |
| What the provider did: held / captured / refunded amounts, payment state, operations in doubt | rails (C) | `rail_payments`, `rail_operations` |
| Console feed of payment changes | rails writes, core's audit log reads | `rail_events` (append-only outbox) |

The core derives its budget entries from `onOperation` events; rails keeps no budget numbers.
A hold in doubt reports `unknown`, and the core keeps the reservation until a later event says
`accepted` or `declined`.

**Untrusted input.** Product names, descriptions and any other shop text never reach the
engine: a command has ids, a hash, a currency and an integer. Amounts are integer tetri on
every internal interface and are converted to TBC's decimal format only inside
`tbc-client.mts`. The saved-card reference (`recId`) is passed from the grant to the provider
call and is not stored, logged, put in events or returned by rails; views show only the
masked card number the provider returns. Credentials live in env vars and are never written
to an error, an event or a log (tested for the client secret).

## Lifecycle

`hold -> capture -> refund`, or `hold -> release`. States are the shared `PaymentState` values
that rails owns: `submitting`, `unknown`, `held`, `captured`, `released`, `refunded`, `declined`.

| Operation | Allowed when | Amount rule | Provider call |
|---|---|---|---|
| `hold` | grant from the core, cart not consumed, not expired | equals the authorized total | `POST /v1/tpay/payments/execution`, `preAuth: true` |
| `capture` | `held`, nothing in doubt | <= held (TBC returns the rest) | `POST /v1/tpay/payments/{payId}/completion` |
| `release` | `held`, nothing in doubt | the full hold | `POST /v1/tpay/payments/{payId}/cancel` |
| `refund` | `captured` or `refunded`, confirmed in the core | cumulative <= captured | `POST /v1/tpay/payments/{payId}/cancel` |
| reconcile | an operation is `unknown` | none | `GET /v1/tpay/payments/{payId}` only |

What the engine guarantees, each with a test:

- The operation id and its link to the authorized payment are stored before dispatch. The
  provider is never called inside a SQLite transaction.
- The same command again returns the recorded result with `replayed: true` and makes no
  provider call. The same operation id with different input is `IDEMPOTENCY_CONFLICT`.
  A second operation id cannot hold a consumed cart (`CART_ALREADY_USED`).
- A definite refusal (`400` with a TBC `resultCode`, or a record whose status is `Failed`)
  is `declined`. A timeout, a dropped connection, a 5xx or a crash after dispatch is `unknown`:
  the reservation stays, nothing is re-sent, and while it is open no other operation on that
  payment is accepted (`UNRESOLVED_OPERATION`).
- `recover()` at startup turns every `submitting` operation into `unknown`. `reconcileAll()`
  then reads provider records. If the provider's payment id is not known and the provider
  offers no lookup by our id (TBC documents none), the operation stays `unknown` for review.
- A callback is only a notification. The engine fetches the payment and applies it only when
  the record names our payment (`extra2`), and amount and currency match. Duplicate and late
  callbacks change nothing; no transition goes backwards (`TRANSITIONS` in `payment-engine.mts`).
- A failed refund is a `declined` *operation* on a payment that stays `captured`; a failed
  purchase is a payment in state `declined`. A refund in doubt is an `unknown` operation on a
  `captured` payment. The three are different in every view and event.
- An analyst can close an operation as "did not happen" only when the provider shows no
  conflicting record; if the provider shows it applied, the evidence wins.

## Interfaces

### For the bank service (owner B / Gari)

```ts
import { PaymentEngine } from "./rails/payment-engine.mts";
import { createProvider } from "./rails/provider-config.mts";
import { handleTbcCallback, reconcileByAnalyst, errorBody } from "./rails/http-handlers.mts";

const engine = new PaymentEngine(db, createProvider(), core);   // db: the bank's one SQLite connection
engine.recover();                 // once, before serving: submitting -> unknown
await engine.reconcileAll();      // reads provider records; submits nothing
```

`db` must offer `exec` and `prepare().get/all/run` (the `Store` interface). It was run with
`node:sqlite`; it is written to fit `better-sqlite3` as well, which has **not** been run here.
The engine and the core must share one connection, because the authority port is called
inside the engine's transaction.

`core` implements `PaymentAuthority` (`authority.mts`): three synchronous methods, no I/O, no
transaction control.

```ts
claimHold({ paymentId, operationId, now })
  -> { ok: true, grant: { paymentId, customerId, keyId, cartId, cartHash, merchantId,
                          currency: "GEL", amountTetri, expiresAt, approvalId?, fundingRef } }
   | { ok: false, reasons: string[] }          // e.g. ["KEY_REVOKED"], ["CART_EXPIRED"]
claimFollowUp({ action: "capture" | "release" | "refund", paymentId, operationId, amountTetri, now })
  -> { ok: true } | { ok: false, reasons }      // e.g. ["REFUND_NOT_CONFIRMED"]
onOperation(event)    // accepted | declined | unknown, with held / captured / refunded totals
```

Commands and results:

```ts
engine.apply({ operationId, paymentId, cartId, cartHash, merchantId, currency: "GEL",
               action: "hold" | "capture" | "release" | "refund", amountTetri })
  -> { operationId, paymentId, action, amountTetri,
       operationStatus: "accepted" | "declined" | "unknown",
       state, heldTetri, capturedTetri, refundedTetri, detail,
       providerMode: "mock" | "sandbox", providerPaymentRef, replayed }
  // throws EngineError { code, reasons } when nothing was sent:
  // INVALID_COMMAND, NOT_AUTHORIZED, AUTHORIZATION_MISMATCH, IDEMPOTENCY_CONFLICT,
  // CART_ALREADY_USED, PAYMENT_MISMATCH, UNRESOLVED_OPERATION, INVALID_TRANSITION,
  // AMOUNT_EXCEEDS_HOLD, AMOUNT_EXCEEDS_REFUNDABLE, RELEASE_MUST_BE_FULL
```

Routes from AGENTS.md section 5 and what backs them:

| Route or tool | Rails call |
|---|---|
| `POST /tbc/callback` | `handleTbcCallback(engine, body)`; always answer 200 |
| `POST /api/payments/:id/reconcile` | `reconcileByAnalyst(engine, id, body, analystId)` |
| `POST /api/payments/:id/cancel` | core builds a `release` command, `engine.apply` |
| `POST /api/disputes/:id/confirm` | core records the confirmation, builds a `refund` command, `engine.apply` |
| `GET /api/payments` | `engine.getPayment(id)` per payment (`PaymentView`) |
| `GET /api/events` | `engine.eventsSince(seq)` for catch-up, `engine.subscribe(fn)` for live events |
| MCP `get_payment_status` | `engine.getPayment(id)?.state`, else the core's own state |

Errors map to `{ "error": { "code", "message" } }` with `errorBody(error)`.

### For the frontend (Gari)

`engine.getPayment(payment_id)` returns the payment facts (`PaymentView`):

```json
{
  "payment_id": "pay_…", "cart_id": "cart_…", "cart_hash": "…", "merchant_id": "shop_a",
  "customer_id": "cus_demo", "approval_id": null, "currency": "GEL",
  "authorized_tetri": 9600, "held_tetri": 0, "captured_tetri": 9600,
  "refunded_tetri": 9600, "refundable_tetri": 0,
  "state": "refunded",
  "unresolved_operation": null,
  "provider": { "mode": "mock", "label": "simulator", "payment_ref": "sim…", "card_masked": "510000******4242" },
  "operations": [ { "operation_id": "…", "action": "hold", "amount_tetri": 9600, "status": "accepted",
                    "detail": null, "source": "provider_response", "created_at": "…", "resolved_at": "…" } ],
  "created_at": "…", "updated_at": "…"
}
```

- `state` is the latest **confirmed** state. `unresolved_operation` is non-null while something
  is in doubt; show it next to the state rather than instead of it.
- `provider.mode` / `provider.label` say what actually executed the payment: `"mock"` /
  `"simulator"` or `"sandbox"` / `"TBC"`. There is no other value. Label every provider call
  in the console with it.
- `provider.payment_ref` is safe to show. No card reference, credential or secret is in this view.
- `held_tetri` is what is blocked right now (0 after capture or release).

Goods total, delivery fee, final amount, the rule limit, the decision and its readable reason
are the core's facts, not rails'. Until the core exists, `FixtureCore.orderView()` shows one
shape that carries everything an order screen needs (`order`, `rule`, `decision` with
`reason_text.en` / `.ka`, `payment`, `receipts`, `events`); run the demo with `--json` to see
it filled in. The real route shape is the core owner's decision.

Console feed events (`RailEvent`, the `AuditEvent` shape plus `seq`):

```json
{ "seq": 4, "id": "evt_…", "at": "…", "kind": "payment.state", "subject_id": "pay_…",
  "data": { "action": "capture", "operation_id": "…", "operation_status": "accepted", "state": "captured",
            "amount_tetri": 9600, "held_tetri": 0, "captured_tetri": 9600, "refunded_tetri": 0,
            "detail": null, "source": "provider_response", "provider_payment_ref": "sim…",
            "provider": "simulator", "provider_mode": "mock" } }
```

A command refused before dispatch is also an event: `data.rejected: true`, `data.error` the
engine code, and `reasons` when a shared `ReasonCode` applies.

### For the shopping agent (bank MCP tools)

The agent never calls this folder. It calls the bank MCP tools from AGENTS.md section 5, which
the bank service implements. What rails contributes to their answers:

| Tool | Input | Output | Where the payment part comes from |
|---|---|---|---|
| `request_payment` | `Signed<PaymentRequest>` | `Decision { payment_id, status, reasons, approval_id? }` | `approved` only after the provider's record confirms the hold; `unknown` when the hold is in doubt; `declined` + `PAYMENT_DECLINED` when the provider refused |
| `get_payment_status` | `{ payment_id }` | `{ payment_id, state, reasons }` | `state` = `engine.getPayment(id).state` once a hold was dispatched; before that the core's `pending_approval` / `reserved` / `declined` |

Rules for the agent, already matched by `services/agent`: on `unknown` do not send the request
again; poll `get_payment_status`. `approved` means a verified hold, not a capture: only
`state: "captured"` is a completed charge. A new quote is a new cart and a new
`request_payment`. Nothing the agent sends can set an amount, an approval or a delivery
address: the cart is the shop's signed quote and the decision is the core's.

No Claude call exists in this folder and none is simulated. The engine runs and is tested
without an Anthropic key.

## TBC Checkout

Read from the official documentation on 2026-12-05 (https://developers.tbcbank.ge/llms.txt and
the Checkout pages). Nothing below was verified by calling TBC.

Documented and used by `tbc-client.mts`:

| Purpose | Request | Notes |
|---|---|---|
| Token | `POST /v1/tpay/access-token`, form `client_id`, `client_secret`, header `apikey` | cached in memory until it expires |
| Hold on a saved card | `POST /v1/tpay/payments/execution` with `recId`, `money { amount, currency }`, `preAuth: true`, `initiator`, `merchantPaymentId`, `extra2` | returns `payId`, `status` |
| Payment details | `GET /v1/tpay/payments/{payId}` | `status`, `amount`, `confirmedAmount`, `returnedAmount`, `currency`, `extra2`, `resultCode`, card mask |
| Capture | `POST /v1/tpay/payments/{payId}/completion { amount }` | amount <= transaction amount |
| Release / refund | `POST /v1/tpay/payments/{payId}/cancel { amount }` | 200 with no body |
| Callback | TBC posts `{ "PaymentId": "…" }` and expects 200 | from the documented source addresses in `TBC_CALLBACK_SOURCE_IPS` |

Consequences built into the engine:

- TBC documents **no idempotency key** and **no lookup by `merchantPaymentId`**. Details do not
  return `merchantPaymentId`. So a hold whose response was lost can be found again only through
  a callback carrying its `payId`, or by an analyst who supplies the `payId`. Until then it
  stays `unknown`. The simulator's `/admin/payments?merchantPaymentId=` lookup is a
  simulator-only convenience and is not evidence that TBC offers one; the TBC adapter has no
  such method.
- Our `pay_…` id is sent as `extra2` (and `merchantPaymentId`), because `extra2` is the field
  the details response is documented to return. A payment id that does not fit `extra2`
  (52 characters, letters, digits, `_`, `-`) is refused before sending.

Needs the TBC mentor or merchant enablement before `TBC_MODE=sandbox` means anything:

1. A non-production environment. The only documented host, `api.tbcbank.ge`, is production
   (the FAQ describes testing on a real merchant with a 100 GEL limit). The adapter **refuses
   that host in every mode**. There is no live mode in this code.
2. Saved-card (recurring) payments and pre-authorization enabled for the merchant.
3. Whether details echo `extra2` for a saved-card execution, and whether a callback is sent
   for it. Without the echo, automatic matching is impossible and every doubtful payment needs
   an analyst.
4. The right `initiator` value for an agent-triggered payment on a saved card (the adapter
   sends `"merchant"`).
5. Whether a full cancel of an uncaptured pre-authorization is allowed, and the status it
   leaves (the engine expects `Returned`).
6. The partial-refund rules ("one partial cancel on the transaction day, further ones on the
   following days") as they apply to captured pre-authorizations.

Mode selection (`provider-config.mts`): `TBC_MODE=mock` is the default and uses the simulator
on `127.0.0.1:4300`. `TBC_MODE=sandbox` needs `TBC_BASE_URL` (https, not the production host),
`TBC_API_KEY`, `TBC_CLIENT_ID`, `TBC_CLIENT_SECRET`. Any other value is an error at startup.

## Real, simulator, fixture

| Piece | File | Status |
|---|---|---|
| Payment engine, state machine, idempotency, recovery, reconciliation | `payment-engine.mts` | real |
| Authority port, provider port | `authority.mts`, `provider.mts` | real (interfaces) |
| TBC Checkout adapter | `tbc-client.mts` | real code, run only against the simulator |
| Callback and analyst-reconcile handlers | `http-handlers.mts` | real; not mounted on a server yet |
| TBC Checkout | `mock-tbc.mts`, `mock-tbc-server.mts` | **MOCK**: local HTTP simulator with failure switches |
| Authorization core (rule, key, checks, reservation, approval, refund confirmation, receipts) | `fixtures/fixture-core.mts` | **FIXTURE** for owner B's core. Not supplied: agent authentication and signature, passkeys, categories, period budgets, disputes, signed receipts |
| Shop quote | `fixtures/fixture-shop.mts` | **FIXTURE** for the shop MCP `create_checkout` |
| `canonical`, hashing, ids, signing | `fixtures/fixture-shared.mts` | **FIXTURE** for `packages/shared` |
| Customer and analyst identity | arguments in the fixture core | **FIXTURE**: not authenticated |
| Solana receipt seals | none | not integrated here. Sealing reads finished receipts and sits outside the authorization and capture path; nothing in this folder waits for it |
| Claude / MCP | none | not part of this folder |

## Tests

31 tests in four files, each with its own in-memory or temp-file database and its own
simulator on a free loopback port:

- `payment-engine.test.mts`: malformed commands and impossible amounts; no matching
  authorization, mismatched cart / merchant / amount, expired or revoked grant, extra fields
  dropped; concurrent identical holds, idempotency conflict, consumed cart; partial capture,
  partial refunds, repeated refund, cumulative refund limit; refund confirmation used once;
  provider decline vs release vs failed refund; the payment view carries nothing secret.
- `recovery.test.mts`: lost responses for hold, capture and refund; timeout, 5xx and
  unverifiable holds; a request the provider never saw; restart and crash-after-dispatch on a
  file database; two connections racing for one cart; reconciliation with and without a
  provider lookup; callbacks (mismatching record, missing reference, duplicate, late, over
  HTTP); analyst review; nothing is ever re-sent.
- `tbc-client.test.mts`: exact tetri conversion, documented endpoints and fields only,
  refused vs uncertain classification, credential failure, production host refused.
- `acceptance.test.mts`: the A-F scenario through fixtures, engine, adapter and simulator;
  untrusted text and tampered carts; two concurrent orders against one budget; the one-time
  exception; revoke and expiry between reservation and dispatch; lost response keeps the
  reservation.

Benchmark (`bench.mts`, 2026-12-05, this laptop, Node v22.23.5, 300 samples after 30 warm-up
runs, milliseconds, operation: `engine.apply(hold)` to a verified `held`):

| SQLite | Network | p50 | p95 | max |
|---|---|---|---|---|
| memory | none (in-process provider) | 0.40 | 0.51 | 5.96 |
| disk, default journal, `synchronous=FULL` | none | 7.68 | 8.72 | 20.29 |
| disk, WAL, `synchronous=NORMAL` | none | 0.57 | 0.76 | 8.55 |
| memory | HTTP to the simulator on loopback (2 requests) | 1.60 | 2.01 | 8.20 |

These are the engine's share only. The core's checks, the shop, TBC's real latency and any
model call are not in them. No optimization was done on the strength of these numbers; the
one actionable finding is for the bank service: open the database in WAL mode.

## Known limits

- The engine has run only with the fixtures above. Integration with the real core is the
  `PaymentAuthority` port plus one shared SQLite connection; it has not been tried because the
  core is not on `main`.
- One process. The in-flight map that joins concurrent duplicates lives in memory; the
  database constraints (unique cart, unique unresolved operation) are what hold across restarts.
- The simulator keeps its payments in memory. Restart it and a payment in doubt can no longer
  be found; it then stays `unknown`, which is the correct outcome.
- Capture and refund timing rules at TBC (30 days to complete, same-day partial cancel) are
  emulated only as far as the documentation states them.
