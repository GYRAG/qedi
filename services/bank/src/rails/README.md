# TBC rail (`services/bank/src/rails`)

Owner: C (Aleksandre). This folder is the bank's way to the card-payment provider. It decides
nothing about who may spend what: the bank (owner B) owns authorization, the reservation, the
payment state machine, receipts and the audit log. Rails turns one provider call into one of
three answers, and never treats an uncertain answer as a failure.

Everything here runs against the **local simulator** only. Nothing in this folder has been run
against any TBC environment, and the production host is refused in every mode.

## What the bank calls

`rail.ts` implements the bank's `Rail` port (`../ports.ts`) on the TBC adapter.

| `executeHold` sees | It returns | The bank records |
|---|---|---|
| A hold for the exact amount in GEL, status `WaitingConfirm` | `{ outcome: "held", tbc_pay_id }` | `held` |
| `400` with a decline code TBC documents, a record with status `Failed` or `Expired`, or nothing could be sent (no token, funding that is not a saved card) | `{ outcome: "declined" }` | `declined`, budget freed |
| A timeout, a dropped connection, a `5xx`, a `400` with any other code, a different amount or currency, a status that is not final | throws | `unknown`: reservation kept, nothing sent again |

One call is at most one provider submission. Nothing is retried.

`TbcRail` also has `capture`, `cancel` and `details`, with the same mapping. The bank's Rail port exposes all three.

- `capture({ payment_id, tbc_pay_id, amount_tetri })`: completes a hold for up to its amount.
  Confirmed only when the provider's record shows `Succeeded` with that captured amount.
- `cancel({ payment_id, tbc_pay_id, amount_tetri })`: releases a hold (the full amount; TBC
  cannot partially cancel a pre-authorisation) or refunds a captured payment (up to captured
  minus returned). Confirmed only when the returned amount grew by exactly that much.
- `details(tbc_pay_id)`: the provider's record in tetri, with our `pay_…` id when the provider
  echoes it.
- Both changes answer `{ outcome: "done", record }` or `{ outcome: "declined", reason }`, and
  throw when the outcome is not known. A change that cannot apply (wrong state, too much,
  another payment's id) is declined before anything is sent.

`callback.ts` has `tbcCallback({ rail, bank }, body)`, the handler for `POST /tbc/callback`.
TBC's callback carries only its payment id and is not authenticated, so it is treated as a
hint: the provider's record is fetched and applied only to a payment of ours that is
`unknown`, when the record names it with the same amount and currency (`judgeHold` in
`rail.ts`). Repeats, late notifications and junk change nothing.

## Try it (PowerShell, from the repository root)

```powershell
npm run check
```

```powershell
npm run dev:tbc -w services/bank
```

```powershell
Invoke-RestMethod http://127.0.0.1:4300/admin/stats
```

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4300/admin/next -ContentType application/json -Body '{"outcome":"drop"}'
```

- `npm run check` runs the rails tests with the bank's own. `rail.test.ts` drives a whole
  payment: the real bank, this rail and the simulator over HTTP.
- `npm run dev:tbc -w services/bank` (also started by the root `npm run dev`) is the simulator on `127.0.0.1:4300`.
- `POST /admin/next` sets the next outcome: `ok`, `decline`, `decline_400`, `unlisted_400`,
  `drop` (the charge happens, the answer is lost), `drop_request`, `timeout`, `error_500`,
  `duplicate_callback`. Selecting another outcome before the first is used replaces the previous unscoped selection. Add `"on": "execution" | "completion" | "cancel" | "details"` to aim it.
- `drop` still sends the automatic callback: normal bank startup can recover `unknown → held`.
- `drop_no_callback` loses both the execution response and its automatic callback, once.
  It applies only to execution. The simulator still holds the funds; the bank must keep
  `unknown` and its reservation until evidence is supplied. For example:

  ```powershell
  Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4300/admin/next -ContentType application/json -Body '{"outcome":"drop_no_callback"}'
  ```

## Bank wiring on main

The saved-card bank starts with `createRail()` in [index.ts](../index.ts).
The [port](../ports.ts) includes hold, capture, cancel and details. The
[HTTP app](../app.ts) mounts `POST /tbc/callback`. Both a directly confirmed
hold and a hold recovered by reconciliation notify the shop via `placeOrder`.

For manual reconciliation, [reconcileChecked](../bank.ts) requires a provider
payment ID, fetches its details and calls `judgeHold`. Missing records, an
unavailable provider or a conflicting verdict leave the reservation in place.
Both the manual route and the automatic callback require the provider to echo our
payment reference. A matching amount alone leaves the payment unresolved.

## Rehearse the saved-card demo

From a fresh disposable checkout with Node 22+, start the normal bank, HTTP
simulator, shops, web app and scripted shopping agent on isolated ports:

```powershell
npm.cmd ci
npm.cmd run keys
npm.cmd run demo -- --fixture --demo-confirmation
```

Open the printed web URL for a manual rehearsal. For the repeatable check,
leave that server running and use a second PowerShell in the same checkout.
Start the probe before making any purchases or linking a card in the browser:

```powershell
npm.cmd exec -- tsx integration/smoke/customer-probe.mts
```

The [customer probe](../../../../integration/smoke/customer-probe.mts) uses the
same Vite proxy, agent, bank MCP and simulator as the UI. It links the demo card,
checks the 104 GEL delivered cart against the 100 GEL per-order limit and runs
separate 93.20 GEL orders for capture and cancellation. It replays the captured
task and delivery, checks signed receipts and compares simulator counters. It
also drops an execution response and its callback, checks that the budget stays
reserved and reconciles against the matching simulator record. Per-order counts
and receipt checks are in `integration/smoke/output/customer-result.json`.
The simulator's evidence lookup is a local operator aid. The seven questions
below cover the evidence we still need from TBC.

## TBC Checkout

Read from the official documentation on 2026-12-05 (https://developers.tbcbank.ge/llms.txt and
the Checkout reference pages). Nothing below was verified by calling TBC.

| Purpose | Request | Notes |
|---|---|---|
| Token | `POST /v1/tpay/access-token`, form `client_id`, `client_secret`, header `apikey` | cached in memory until it expires |
| Hold on a saved card | `POST /v1/tpay/payments/execution` with `recId`, `money { amount, currency }`, `preAuth: true`, `initiator`, `merchantPaymentId`, `extra2` | returns `payId`, `status`, `amount`, `currency` |
| Payment details | `GET /v1/tpay/payments/{payId}` | `status`, `amount`, `confirmedAmount`, `returnedAmount`, `currency`, `extra2`, `resultCode`, card mask |
| Capture | `POST /v1/tpay/payments/{payId}/completion { amount }` | amount <= transaction amount; TBC returns the rest |
| Release / refund | `POST /v1/tpay/payments/{payId}/cancel { amount }` | 200 with no body |
| Callback | TBC posts `{ "PaymentId": "…" }` and expects 200 | source addresses in `TBC_CALLBACK_SOURCE_IPS` |

- **Refusals.** A business refusal is a `400` with a `resultCode`. The documented decline codes
  are `decline_general`, `decline_expired_card`, `decline_suspected_fraud`,
  `decline_restricted_card`, `decline_invalid_card_number`, `decline_not_sufficient_funds` and
  `decline_card_not_effective` (`TBC_DECLINE_CODES` in `tbc-client.ts`). Only these are a
  definite decline. `check_with_acquirer` and any code not on the list stay uncertain.
- **No idempotency key and no lookup by `merchantPaymentId`.** A hold whose answer was lost can
  be found again only through a callback carrying its `payId`, or by an analyst who supplies
  it. The simulator's `/admin/payments?merchantPaymentId=` is a simulator-only convenience.
- **Our `pay_…` id travels as `extra2`** (and `merchantPaymentId`), because `extra2` is the
  field the details response is documented to return. An id that does not fit (52 characters)
  is refused before sending.
- **Money** is integer tetri everywhere and becomes decimal lari only inside `tbc-client.ts`.
  Amounts that are not whole tetri are refused on both sides, never rounded.

To confirm with the TBC mentor before `TBC_MODE=sandbox` means anything:

1. A non-production environment. The only documented host, `api.tbcbank.ge`, is production.
2. Saved-card payments and pre-authorisation enabled for the merchant.
3. Whether details echo `extra2` for a saved-card execution, and whether a callback is sent.
   Without the echo a payment in doubt cannot be matched automatically.
4. Whether a declined saved-card execution can also come back as `200` with status `Failed`
   (documented: `400` with a `resultCode`). The rail treats both as a decline.
5. The right `initiator` for an agent-triggered payment (the adapter sends `"merchant"`).
6. Whether a full cancel of an uncaptured pre-authorisation is allowed, and that it ends as
   `Returned` with the full `returnedAmount`.
7. The partial-refund rule ("one partial cancel on the transaction day") for captured holds.

`TBC_MODE=mock` is the default. `TBC_MODE=sandbox` needs `TBC_BASE_URL` (https, never the
production host), `TBC_API_KEY`, `TBC_CLIENT_ID` and `TBC_CLIENT_SECRET`. Any other value is an
error when the rail is created.

## Implementation and test coverage

| Piece | File | Status |
|---|---|---|
| `Rail` port implementation, callback handler | `rail.ts`, `callback.ts` | wired into the saved-card bank on main; simulator-tested |
| TBC Checkout adapter | `tbc-client.ts`, `provider.ts`, `provider-config.ts` | real code, run only against the simulator |
| TBC Checkout | `tbc-simulator.ts`, `mock-tbc.ts` | **MOCK**: local HTTP simulator with failure switches, fixed public credentials and one fake saved card |
| Shop cart, customer and agent keys in tests | `../test-helpers.ts` (the bank's) | test fixtures |

## Tests

The adapter and client tests use isolated simulators. The bank tests use SQLite; the
customer rehearsal above uses a fresh on-disk database.

- `rail.test.ts`: through the real bank. Over the limit never reaches the provider; one hold
  for the exact amount with a bank-signed receipt; decline frees the budget; a lost answer,
  timeout, `5xx` or undocumented refusal code is `unknown` and keeps it; two orders racing for
  one budget; a key revoked before sending; capture, cancel and details; callbacks.
- `tbc-client.test.ts`: exact tetri conversion, documented endpoints and fields only, refused
  against uncertain, the documented decline codes, credentials never in an error, production
  refused, the simulator refusing fractional tetri.

## Known limits

- If the provider echoes no `extra2` and the answer to a hold is lost, nothing can match that
  payment automatically. It stays `unknown` with its budget reserved.
- The simulator keeps payments in memory. Restart it and a payment in doubt cannot be found.
- The bank's rail timeout and the adapter's request timeout are both 15 seconds. A slow token
  call followed by a slow hold can outlast the bank's wait: the payment is then `unknown`
  while the hold completes, which is the safe side.
- On main, `/api/cards/*` in [hackathon.ts](../hackathon.ts) links the simulator's test card. A real saved-card registration needs mentor-enabled Checkout test access and bank route integration.
