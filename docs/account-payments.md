# Card-free account payments: TBC research and handoff

Checked against official TBC documentation on 5 December 2026. No TBC payment, consent, login or sandbox call was made. These are documentation findings, not verified external integration.

## What the documentation establishes

TBC publishes Payment Initiation Service endpoints, with test integration hosts and JWS signing requirements. Its overview requires a signed body and request headers including host, X-Request-ID, digest and PSU headers. That is a distinct interface from saved-card Checkout. See [PIS overview](https://developers.tbcbank.ge/reference/payments-api-overview) and [single payment initiation](https://developers.tbcbank.ge/reference/post_v1-payments-payment-product).

The [account-access consent endpoint](https://developers.tbcbank.ge/reference/post_v2-consents-account-access) grants account-data access. `recurringIndicator` permits repeated data access; it does not establish authority to execute future purchases. Its documented scope, validity and access frequency belong to AIS consent. Qedi therefore keeps linking and its own shopping permission separate.

The [payment authorisation endpoint](https://developers.tbcbank.ge/reference/post_v1-payment-service-payment-product-paymentid-authorisations) describes bank authorisation/SCA. Qedi's local checkbox or passkey must never be treated as successful bank authorisation. Until a verified result is known, show pending confirmation/unknown and keep the reservation.

TBC also documents [recurring payment setup](https://developers.tbcbank.ge/reference/post_v2-recurring-payments-payment-product-1), [multiple recurring payment setup](https://developers.tbcbank.ge/reference/post_v2-multiple-recurring-payments-payment-product-1), and [subsequent multiple-recurring initiations](https://developers.tbcbank.ge/reference/post_v2-multiple-recurring-payments-payment-product-paymentid-initiations-1). The latter takes an existing payment id, an instructed amount and execution date/time. This is a candidate to investigate for prior bank consent; it is not evidence that arbitrary future shopping across merchants is permitted. Documentation examples mention other payment products/card errors too, so we must confirm the account-only variant rather than infer it.

The references expose different versioned test bases (`/0.8`, `/v2`, and `xs2a-sandbox`). Ask TBC for the supported combination and current OpenAPI schema. Do not invent a unified base, response field or retry guarantee.

## Exact questions for the TBC mentor

1. Enable a **zero-real-money consumer AIS/PIS sandbox** for this hackathon, with test customer/debtor and merchant/creditor accounts and fake balances. Confirm explicitly that no real card, recId, funded real account or production transfer is required.
2. Which supported version/base should we use for account consent, account/balance reads, payment initiation, authorisation, status reads and cancellation? Provide test access, redirect registration, TPP identity/client credentials, signing certificate and any mTLS requirements. Secrets belong only in the server's local configuration.
3. Can the customer give prior bank consent for repeated purchases of variable amounts and from different merchants? Does multiple-recurring payment initiation cover this use case? Which creditor, amount, total, expiry and frequency restrictions are enforced by the bank? When is fresh SCA required, and how is the mandate revoked?
4. Which independently fetched status is definitive settlement, rejection or pending bank confirmation? Which returned identifiers bind the operation to debtor account, creditor, currency, exact amount and our unique reference? Provide response examples and status/signature validation rules.
5. If a request is accepted but its response is lost, what supported idempotency and exact-reference lookup exists? Does X-Request-ID deduplicate money movement or only correlate requests? What evidence resolves an operation without a provider id? Until confirmed, Qedi keeps it unknown and does not resend.
6. How are failed/partial transfers and account-payment reversals handled? These are separate from card capture/release/refund and are not implemented by the account simulator.

## Implemented local boundary

`services/bank/src/accounts/rail.ts` is deliberately **not** a TBC client. It talks only to a loopback HTTP simulator with custom `/sim/*` routes. The provider persists each unique payment and an exact-payload hash in its own SQLite file. Status evidence must match payment id, account id, shop, amount, currency and cart hash; a mismatched result cannot settle or release a reservation. Its lookup by Qedi payment id is a simulator capability, not an assumed TBC API.

A customer-only demo session and CSRF token separate UI grant mutations from agent MCP tools. This is a local single-customer fixture, not production authentication. An agent bearer token is rejected on customer mutation routes. The model sees scoped MCP tools and signed carts, never bank login credentials, OTPs or account-access tokens. Public receipts contain a provider payment reference, never saved-card references.

The simulator's `confirm` outcome models an external bank confirmation step; no funds move until that step. `drop` debits once and loses the response; Qedi retains the reservation and performs status reads only. Normal startup selects this rail automatically. Real AIS/PIS mode remains unavailable until the above answers and sandbox evidence exist.
