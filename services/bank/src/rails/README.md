# TBC rail (`services/bank/src/rails`)

Owner: C (Aleksandre). This folder is the bank's way to the payment provider: TBC Checkout for a
saved card, and an account simulator for a linked account with no card (direct account payment). It decides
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
| `400` with a decline code TBC documents, a record with status `Failed` or `Expired`, or nothing could be sent (no token, funding this rail has no provider for) | `{ outcome: "declined" }` | `declined`, budget freed |
| A timeout, a dropped connection, a `5xx`, a `400` with any other code, a different amount or currency, a status that is not final | throws | `unknown`: reservation kept, nothing sent again |

One call is at most one provider submission. Nothing is retried.

`TbcRail` also has `capture`, `cancel` and `details`, with the same mapping. They are not on
the port yet, because `ports.ts` is the bank's file (see "For owner B").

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

- `npm run check` runs the 20 rails tests with the bank's own. `rail.test.ts` drives a whole
  payment: the real bank, this rail and the simulator over HTTP.
- `npm run dev:tbc` (also started by `npm run dev`) is the simulator on `127.0.0.1:4300`.
- `POST /admin/next` sets the next outcome: `ok`, `decline`, `decline_400`, `unlisted_400`,
  `drop` (the charge happens, the answer is lost), `drop_request`, `timeout`, `error_500`,
  `duplicate_callback`. Add `"on": "execution" | "completion" | "cancel" | "details"` to aim it.
- Until the bank starts with this rail (below), `npm run dev` payments still go to the
  in-process `mockRail` and do not reach the simulator.

## For owner B

Rails did not edit anything outside this folder. Three changes in the bank connect it:

1. **Start the bank with this rail** (`services/bank/src/index.ts`): replace `rail: mockRail`
   with `rail: createRail()` from `./rails/rail`. `createRail` reads `TBC_MODE`; the default is
   the simulator on `PORTS.tbc_mock`.
2. **Extend the port** (`services/bank/src/ports.ts`), so capture, cancel, refunds and
   reconcile can use the rail. `TbcRail` already satisfies these lines:

   ```ts
   import type { ChangeInput, ChangeResult, RailRecord } from "./rails/rail";

   export interface Rail {
     label: "TBC" | "simulator";
     executeHold(p: { payment_id: string; amount_tetri: number; funding: Rule["funding"] }): Promise<HoldResult>;
     capture(p: ChangeInput): Promise<ChangeResult>;   // held -> captured
     cancel(p: ChangeInput): Promise<ChangeResult>;    // held -> released, captured -> refunded
     details(tbc_pay_id: string): Promise<RailRecord | undefined>;
   }
   ```

   The fake rail in `test-helpers.ts` and `mockRail` need the three methods too, or `mockRail`
   can go once step 1 is done.
3. **Mount the callback** (`services/bank/src/app.ts`):
   `app.post("/tbc/callback", async req => tbcCallback({ rail: deps.rail, bank }, req.body))`.
   It needs only `rail.details`, `bank.listPayments` and `bank.reconcile`.

Two things in the bank that the rail cannot fix from here:

- `bank.reconcile` takes the analyst's word. `outcome: "declined"` frees the budget even if the
  provider holds the money, and `outcome: "held"` accepts any `tbc_pay_id`. With `details` on
  the port it can check first: `judgeHold(record, { payment_id, amount_tetri })` answers
  `held`, `declined` or `open`, and anything `open` should stay `unknown`.
- A payment that goes `unknown -> held` through reconcile or a callback does not call the
  shop's `place_order`. `submit()` only does that on the direct path.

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

## Direct account payment (`tbc_account`)

A rule can be funded by a linked account instead of a saved card:
`{ kind: "tbc_account", account_id, masked }`. For such a rule `executeHold` sends one request
to the account simulator, `POST /account-sim/v1/holds`, with `accountId`, `amountTetri`,
`currency` and `merchantPaymentId`. No card number, card mask or `recId` is involved, and the
Checkout paths are not called at all. The answers map as above: a hold for the exact amount is
`held`; `INSUFFICIENT_FUNDS`, `UNKNOWN_ACCOUNT` and the other listed refusals are `declined`;
a lost answer, a timeout or a `5xx` is `unknown`. With nobody listening on the port the request
was never submitted, so that is a `declined` too.

The bank decides everything else exactly as for a card: the agent's Ed25519 signature, the cart,
the limits and the reservation all run before the rail is called.

**MOCK.** The account simulator (`account-simulator.ts`) is not a TBC API. It runs inside the
simulator process on `127.0.0.1:4300`, with one fake account (`MOCK_TEST_ACCOUNT`, 1,000.00 GEL)
and its own counters and request log:

```powershell
Invoke-RestMethod http://127.0.0.1:4300/admin/account/stats
```

```powershell
Invoke-RestMethod http://127.0.0.1:4300/admin/account/requests
```

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4300/admin/account/next -ContentType application/json -Body '{"outcome":"drop"}'
```

**Real: not connected, and not confirmed with TBC.** Read from TBC's documentation on 2026-12-06
(https://developers.tbcbank.ge/llms.txt). Nothing below was verified by calling TBC:

- Checkout charges without the customer present only through a saved card:
  `POST /v1/tpay/payments/execution` requires `recId` and `money` and has no account field. Its
  "Internet Bank Login" method (code 7) is documented by name only and is switched on by TBC's
  back office.
- Open Banking, Payments V2, "deferred payments" is the closest documented fit.
  `POST /v2/{deferred-payment-service}/{payment-product}` (services `deferred-payments`,
  `secured-deferred-payments`, `multiple-deferred-payments`, `secured-multiple-deferred-payments`)
  takes `debtorAccount`, `creditorAccount`, `instructedAmount` and `requestedExpiryDateTime`, and
  answers with the customer-authorisation links (`scaRedirect`, `scaOAuth`).
  `POST /v2/{deferred-payment-service}/{payment-product}/{paymentId}/initiations` then takes an
  `instructedAmount` and a `closingFlag`, and no customer or redirect headers. Test host
  `https://test-openbanking.tbcbank.ge`.
  - Our reading, not TBC's wording (the pages have no descriptions; the names follow the Berlin
    Group standard): the customer authorises one amount to one payee once, and the provider then
    starts one or several payments within it.
  - Not stated in the docs: whether an initiation can still ask for the customer's authentication,
    what "secured" reserves, and which test customers or accounts exist.
  - It needs a certificate (TBC requires one for its PSD2 APIs), which we do not have, and the
    customer's authorisation on TBC's side. The payee account is fixed when the customer
    authorises, so the money goes to one account, not to whichever shop the agent picks.
- Open Banking V1 payment initiation (`POST /v1/payments/{payment-product}`) is one payment per
  customer authorisation. V2 also lists recurring payments (create, then `…/initiations` with an
  amount and an execution date).
- Business transfers (BIS, DBI) move money from the caller's own business account.

So the account simulator's hold, capture and release paths are our own shape, not TBC's. A real
adapter would be an Open Banking deferred-payments client behind the same `Provider` port, or the
bank's own core-banking call if this layer runs inside the bank. Neither exists. Outside
`TBC_MODE=mock` there is no account provider, and the rail declines `tbc_account` funding without
sending anything.

Not built: linking the account (the customer choosing and confirming it), callbacks for account
holds, and a balance that changes outside this simulator.

## Real, simulator, not wired

| Piece | File | Status |
|---|---|---|
| `Rail` port implementation, callback handler | `rail.ts`, `callback.ts` | real; the bank does not start with them yet |
| TBC Checkout adapter | `tbc-client.ts`, `provider.ts`, `provider-config.ts` | real code, run only against the simulator |
| Direct account payment | `account-simulator.ts` | **MOCK**: local HTTP account-hold service with one fake account. No real service exists behind it |
| TBC Checkout | `tbc-simulator.ts`, `mock-tbc.ts` | **MOCK**: local HTTP simulator with failure switches, fixed public credentials and one fake saved card |
| Shop cart, customer and agent keys in tests | `../test-helpers.ts` (the bank's) | test fixtures |

## Tests

20 tests in three files. Each test that needs a provider starts its own simulator on a free
loopback port, and the bank runs on its in-memory database.

- `rail.test.ts`: through the real bank. Over the limit never reaches the provider; one hold
  for the exact amount with a bank-signed receipt; decline frees the budget; a lost answer,
  timeout, `5xx` or undocumented refusal code is `unknown` and keeps it; two orders racing for
  one budget; a key revoked before sending; capture, cancel and details; callbacks.
- `account-rail.test.ts`: through the real bank, a rule funded by a linked account. The limit and
  the agent signature refuse first; then exactly one request to the account simulator with no
  card reference and none to Checkout; a lost answer is `unknown` and is not sent again; an
  unknown account and an empty balance are refused; capture, refund and release.
- `tbc-client.test.ts`: exact tetri conversion, documented endpoints and fields only, refused
  against uncertain, the documented decline codes, credentials never in an error, production
  refused, the simulator refusing fractional tetri.

## Known limits

- The bank does not start with this rail yet, so `npm run dev` has not been exercised end to
  end with it. The tests are the evidence.
- If the provider echoes no `extra2` and the answer to a hold is lost, nothing can match that
  payment automatically. It stays `unknown` with its budget reserved.
- The simulator keeps payments in memory. Restart it and a payment in doubt cannot be found.
- The bank's rail timeout and the adapter's request timeout are both 15 seconds. A slow token
  call followed by a slow hold can outlast the bank's wait: the payment is then `unknown`
  while the hold completes, which is the safe side.
- The save-card flow (`/api/cards/*`) is not here.
