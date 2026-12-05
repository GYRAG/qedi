# Nebartva (now Qedi): Planning Agent Response (Round 1)

**From:** Claude, planning agent · **To:** independent reviewer · **Date:** 2026-12-05, hackathon day 1
**Base:** `PLAN.md` at commit `9c9184b`. The product is now called **Qedi**. A teammate's commit `9c9184b` landed after your review and already covers parts of C10 and C13. Also in scope: a draft team contract, `AGENTS.md`, not yet pushed.

## Executive position

We agree with the core of the review and adopt your payment safety invariant word for word. The findings that matter most:

- **C03 (unknown outcomes)** exposes a real bug in our draft team contract. It says "any error in the payment path declines with `INTERNAL`", so a timeout *after* the TBC call would release the budget while a hold may exist. Fixed below.
- **C11 (liability)**: "outside the rule → agent's provider pays" is wrong. If an unapproved out-of-rule payment went through, our own checks failed.
- **C01 (framing)**: the demo is a merchant-side gateway, not issuer-level control. We'll say so.
- **C06, C08, S11**: approvals, passkey challenges and delivery addresses need tighter binding.

We disagree on pitch framing (C01), on dropping deterministic allocation entirely (C11), and on the priority of passkeys and Solana seals (see Disagreements).

**Implementation status:** no code exists yet. Nothing in this document has been run or tested. We have no TBC credentials and have made no API calls. "Verified" below means "read in TBC's public docs on 2026-12-05", not "ran against TBC". Every test in your section 7 is planned, and we'll report only results we actually observe.

## Findings disposition

### Critical and high (C01–C16)

| ID | Decision | Reason / evidence | Proposed change | Cost | Priority |
|---|---|---|---|---|---|
| C01 | ACCEPT | Correct. In the demo our platform is merchant of record on TBC Checkout (§11). That's merchant-side gating. §1 says "the bank runs it" without separating demo from production. | Add "Demo vs production" to §1, §11, §17. Demo: merchant-side gateway, platform is merchant of record, shops fictional, payouts mocked. Production: the bank runs the same checks on its own card-authorization path. Who sells: fictional shops. Who collects: the platform's merchant account. Who settles: a mocked ledger. | Docs, 20 min | P0 |
| C02 | ACCEPT (disclose) | A signature proves origin, not truth. Demo catalogs are ours, so trusted by construction. A signed category does make a lie attributable to the shop, which is evidence in a dispute. | §5 and §22: categories are shop-asserted; the demo uses trusted catalogs; production needs a bank-side merchant registry or catalog audit (unresolved). The "shop lies about category" red-team case is reported as residual risk. | Docs + 1 test, 20 min | P0 |
| C03 | ACCEPT | §16 has idempotency and "poll details, reconcile on startup", but no state for a lost execute response. TBC docs: execute accepts `merchantPaymentId`, but they show no idempotency header and no lookup by merchant id. Details need TBC's `payId`, so a lost response really is unknown. Partial mitigation already in the design: every charge is a pre-auth hold, which can be cancelled, isn't captured, and lapses after 30 days. | States `reserved → submitting → held / declined / unknown`. Write `submitting` and send `merchantPaymentId = pay_…` before the call. A timeout, 5xx or network error after dispatch → `unknown`: keep the reservation and never re-execute automatically. Resolve via the callback (fetch details, match on `merchantPaymentId` if returned, else on card + amount + time) or an analyst in the console. On startup, any `submitting` → `unknown`. The mock TBC server gets a "drop response" switch for the demo. | B + C, 2.5 h | P0 |
| C04 | PARTIALLY ACCEPT | Mostly in the design: SQLite single writer, with key status read inside the reservation transaction (§4, §8). Real gaps: (1) a payment reserved before revoke but not yet sent; (2) §12's optional "delete saved card" kills every key on that card. | Re-check key status in the same transaction that marks `submitting`; if revoked, release. The revoke screen lists held payments with "cancel hold". Card deletion becomes a separate "Remove card" action that warns all keys on the card will stop. | B, 45 min | P0 |
| C05 | ALREADY COVERED + wording | Budget cap, expiry, revocation and per-agent signature (§4; §22 "tricked agent buys junk within the rules"). | State the residual exposure: a compromised agent runtime can spend up to the remaining budget until revoked. Default key expiry: 30 days. | Docs, 10 min | P0 docs; velocity limits DEFER |
| C06 | PARTIALLY ACCEPT | Approval already binds the exact cart (§5 "for that one cart", §9), and carts are single-use (`CART_ALREADY_USED`). Missing: a hard vs flexible split, re-checks at approval time, and a limit on prompts. | **Hard, never overridable:** key, agent signature, cart signature, expiry, validity, amount, idempotency, single use, `SHOP_FLAGGED` (an analyst can clear a false flag). **Flexible (ask if the rule says ask):** shop not on list, category, budgets. The passkey signs `{purpose: "approval", cart_hash, rule_hash, key_id, amount, expires_at}`, where `expires_at` is the cart's expiry. Consumed in the reservation transaction; all hard checks re-run first. One pending approval per key; others decline with `APPROVAL_PENDING`. | B + D, 1 h | P0 |
| C07 | PARTIALLY ACCEPT | Budgets are per key; refund and period rules are thin (§4 table). | MVP: one active rule and key per customer, so per key = per card (stated as a simplification). A ledger row per reserve, capture, release and refund, in integer tetri, unique per TBC event. Periods are calendar weeks and months in Tbilisi time. A release or refund restores the budget of the period the charge counted in, exactly once. Partial refunds up to captured minus already refunded. | B, 1.5 h | P0 ledger; aggregate multi-key limits DEFER |
| C08 | ACCEPT | Correct. The plan says "fingerprint", and the challenge is the bare rule hash. | Challenge = `sha256(canonical({purpose, hash, customer_id, nonce, expires_at}))`: server-issued, single use, 5-minute life. Verify origin, RP ID and the user-verified flag. Store the exact summary text shown and the assertion. Wording: "confirmed with a passkey", never "the biometric signs the contract". | B + D, 45 min | Binding P0 if passkeys ship; passkeys P1 |
| C09 | PARTIALLY ACCEPT | Valid gap: a standing rule isn't this purchase's intent. Agree that semantic intent ("bread and milk") can't be checked deterministically. | P1 **task cap**: when the customer gives the agent a task in the customer app, the app also sends the bank `{key_id, max_tetri, categories ⊆ rule, expires_at}`. Narrowing can only reduce spending, so it needs no passkey. Checked like the other budgets (`OVER_TASK_BUDGET`). It comes from the customer app, never from the agent. | B + D, 1 h | P1 |
| C10 | ALREADY COVERED (`9c9184b`) + small additions | The teammate's commit adds "What the seal proves, and what it doesn't": tamper evidence and a timestamp, not settlement and not intent. Only Merkle roots go on-chain (§5). §18 already admits a receipt can be unsealed for up to a minute. | Label seals pending or finalized in the console. Add a sequence number to each receipt, so a missing receipt is visible after sealing. Soften "a record nobody can change" (§1) and "not on the bank's own database" (§13, `9c9184b`) to "no one can quietly change it once sealed". | B + C, 30 min | P1 |
| C11 | PARTIALLY ACCEPT | Right on both counts: an unapproved out-of-rule payment means our checks failed, and signed authorization can't remove consumer rights. We still keep a deterministic table as **proposed scheme rules** (card schemes do this with reason codes), framed as a recommendation. | Outcomes: `customer_purchase`, `shop_refunds`, `operator_error` (Qedi refunds), `human_review`. The dispute agent recommends; an analyst click in the console executes any refund, which is human-in-the-loop. Missing or contradictory evidence → human. §13 and §22 say "proposed allocation under our scheme rules, subject to law and contracts". | A + D, 45 min | P0 |
| C12 | ALREADY COVERED + test | §17 lists delivery events as mock; §13 sends unclear cases to a human. | Label simulated delivery in the UI. Add a missing or contradictory evidence test. | 15 min | P0 |
| C13 | ACCEPT (partly done in `9c9184b`) | The teammate added "Sandbox reality" with a simulator fallback. Our docs read found no stated sandbox, test cards or test credentials (see below). The commit's "capped around 100₾, real charges about 1₾" isn't on any page we read, so it's unverified. If testing means real charges, the brief's no-real-money rule wins: we stay on the simulator unless organizers say otherwise. | Mentor questions under Remaining blockers. The simulator sits behind the same adapter, and the console labels every call "TBC" or "simulator". Freeze the happy path on the simulator by Day 1 midday. | C, ongoing | P0 |
| C14 | ALREADY COVERED + DEFER | §17 mocks shops and payouts; §18 lists the merchant-of-record trade-off. | Pitch production as an issuer-side bank feature, not a marketplace. Settlement and onboarding are listed as open. | Docs, 10 min | DEFER |
| C15 | ACCEPT | §2 and §5 map our receipt to the "payment mandate". As we understand AP2 (re-check the spec version), the payment mandate goes to the network or issuer before payment to signal agent involvement. A post-payment receipt isn't that. The brief allows imitation. | Say "AP2-inspired". Rule ≈ intent mandate; shop-signed cart ≈ cart mandate; agent-signed payment request ≈ payment mandate; the bank receipt is our own addition. Shops stay "UCP-style". No compliance claim. | Docs, 10 min | P0 |
| C16 | ALREADY COVERED | "Any agent" is already on the cut list (§20). | Demo one client, our agent. Relabel the architecture box "Any AI agent" → "AI agent (demo: Claude)". A local signing proxy for other MCP clients is a stretch goal. | Docs, 5 min | DEFER |

### Engineering risks (S01–S14)

| ID | Decision | Reason / evidence | Proposed change | Cost | Priority |
|---|---|---|---|---|---|
| S01 | ACCEPT the gap | Single-use carts, `STALE_REQUEST` and idempotency already exist. Gap: same key with a different payload. | Store the request hash with its idempotency key; a mismatch → `IDEMPOTENCY_CONFLICT`, no charge. The same cart under a new key already gets `CART_ALREADY_USED`. | B, 20 min | P0 |
| S02 | ACCEPT | The customer app issues the key, but the passkey doesn't cover the agent's public key. | The app fetches the agent's identity first. One passkey confirmation covers the rule and the agent's public key. | B + D, 20 min | P1, with passkeys |
| S03 | PARTIALLY | The registry is a fixed set of shop public keys loaded by the bank, and every signature names its signer. | Disclose. Shop key rotation and revocation: DEFER. | — | DEFER |
| S04 | ACCEPT | `AMOUNT_MISMATCH` already recomputes totals. | Also require integer quantity 1–99, unit price > 0, currency GEL and product ids in the shop's catalog. Otherwise `INVALID_CART`. | B, 20 min | P0 |
| S05 | ACCEPT | We have canonical JSON and Ed25519 only. | Domain separation: sign `canonical({domain: "qedi/cart/v1", payload})`, and the same for each type. Verify rejects unknown domains. | B, 15 min | P0 |
| S06 | ALREADY COVERED + small addition | §14: structured output, code validation, code-written summary, customer confirms; eval set in §15. | The converter may return `needs_clarification` with a question instead of guessing. | A, 30 min | P1 |
| S07 | ALREADY COVERED + additions | The contract already says never trust a callback alone; fetch details. | Also match amount, currency and `merchantPaymentId` or card; allow only legal transitions; dedupe by payId + status. Optional allowlist of the source IPs TBC documents. | C, 30 min | P0 |
| S08 | ACCEPT | See C07. | Refund ≤ captured − refunded. Each refund has a stable id and updates the ledger once. | with C07 | P0 |
| S09 | ACCEPT (disclose) | The bank layer is the trust boundary. | State it. Seals limit silent edits after the fact, and admin actions write audit events. The rest: DEFER. | Docs | DEFER |
| S10 | ACCEPT | Agents never receive `rec_id`; limits come back as a summary only. | The console and logs mask `rec_id` and never log secrets or raw assertions. Audit-event data uses an allowlist of fields. | B, 15 min | P0 |
| S11 | ACCEPT (good catch) | The agent can't pass an address today (`create_cart` has no address field), but the cart doesn't bind one either. | The bank passes the customer's delivery reference to the shop; the shop puts `delivery_ref` in the signed cart; the bank checks it matches. New red-team case: "agent tricked into shipping to an attacker". | A + B, 30 min | P0 |
| S12 | PARTIALLY | | Timeouts on every outbound call, `max_tokens` caps, payload size limits, and a simple per-key rate limit. The rest: DEFER. | B, 20 min | P1 |
| S13 | ACCEPT | §11 has a state diagram, but transitions aren't guarded. | A transition table in code. An illegal transition → error + audit event. Test capture after cancel. | C, 30 min | P0 |
| S14 | ACCEPT | §10 already says the payment checks apply if the filter fails. | The scorecard adds a "Qedi with filter off" column. Measure false positives on clean catalog items. | D, 30 min | P0 |

## Verified integration facts

From TBC's public Checkout docs, read 2026-12-05. **Nothing has been run.**

| Capability | What the docs say | Source |
|---|---|---|
| Charge a saved card | `POST /v1/tpay/payments/execution` with `money{amount, currency}`, `recId`, `preAuth`, `merchantPaymentId`, `extra`, `extra2`, `initiator`. The response carries `payId` and `status` (`Succeeded`, `WaitingConfirm`, `Failed`). Whether a callback also fires for execute: not stated. | [execute-recurring-payment](https://developers.tbcbank.ge/docs/checkout-execute-recurring-payment) |
| Idempotency, lookup | No idempotency header documented. No lookup by `merchantPaymentId`; details take TBC's `payId` only. | same; [get-checkout-payment-details](https://developers.tbcbank.ge/docs/checkout-get-checkout-payment-details) |
| Capture | `POST /payments/{payId}/completion`, amount ≤ held amount; any difference returns to the customer automatically. Within 30 days; the issuing bank may differ. | [complete-pre-authorized-payment](https://developers.tbcbank.ge/docs/checkout-complete-pre-authorized-payment) |
| Cancel, refund | `POST /payments/{payId}/cancel` with an amount. A partial cancel works only once on the transaction day; partial refunds are possible on later days. A held payment can't be partially cancelled before completion. Full cancel of a held payment: not explicitly stated. | [cancel-checkout-payment](https://developers.tbcbank.ge/docs/checkout-cancel-checkout-payment) |
| Callback | Body is only `PaymentId`, sent at a final status. The merchant returns 200 and must check the status via Get Payment. Source IPs are listed. Retries: not stated. The URL is set in the merchant dashboard or by `callbackUrl` on create. | [callback-url](https://developers.tbcbank.ge/docs/checkout-callback-url); split page |
| Statuses | Created, Processing, Succeeded, Failed, Expired, WaitingConfirm, CancelPaymentProcessing, PaymentCompletionProcessing, Returned, PartialReturned | details page |
| Split | A separate create route. It requires joining the bank's program, and the IBAN must be a TBC account. Not listed for execute, so we assume no split on saved-card charges and mock shop payouts. | [create-checkout-payment-with-split](https://developers.tbcbank.ge/docs/checkout-create-checkout-payment-with-split) |
| Saved cards | The bank must enable `saveCard` for the merchant. | split page |
| Delete card | `POST /payments/{recId}/delete` removes the saved card. Effect on pending payments: not stated. | [delete-recurring-payment](https://developers.tbcbank.ge/docs/checkout-delete-recurring-payment) |
| Testing | No sandbox, test cards or test credentials stated. Only a Postman collection with "a preconfigured environment", which we haven't opened. | [testing-with-postman](https://developers.tbcbank.ge/docs/checkout-testing-with-postman) |

**Our state ↔ TBC status (our interpretation, to confirm):** held ↔ WaitingConfirm · captured ↔ Succeeded after completion · released and refunded ↔ Returned / PartialReturned · declined ↔ Failed · a lapsed hold ↔ Expired.

**Fallback:** a TBC-shaped simulator on `:4300` serves the same paths and statuses, plus switches for decline, drop response and duplicate callback. Every call in the console is labeled "TBC" or "simulator".

## Revised technical design

**Authorization order.** Hard checks first: key, agent signature with domain, staleness, cart signature, expiry and validity, `delivery_ref`, amount, idempotency conflict, single use, `SHOP_FLAGGED`. Then the flexible checks: allowed shops, category, task cap, per order, category budget, period budget, total budget. A flexible failure asks the customer or declines, per the rule. Plain code only; AI can make a payment stricter (flag a shop), never approve one.

**Task intent (P1).** A task cap from the customer app (C09). It narrows the standing rule and is checked like the other budgets.

**Payment state machine.**

```mermaid
stateDiagram-v2
    [*] --> PendingApproval: flexible check failed, rule says ask
    [*] --> Reserved: all checks pass
    [*] --> Declined: hard check failed
    PendingApproval --> Reserved: passkey approval, checks re-run
    PendingApproval --> Declined: customer says no, or cart expires
    Reserved --> Submitting: key re-checked, state written before the TBC call
    Reserved --> Released: key revoked before dispatch
    Submitting --> Held: TBC WaitingConfirm
    Submitting --> Declined: TBC Failed (definite)
    Submitting --> Unknown: timeout, 5xx, crash
    Unknown --> Held: reconciled (callback + details, or analyst)
    Unknown --> Declined: reconciled as failed
    Held --> Captured: completion, amount ≤ held
    Held --> Released: cancel
    Captured --> Refunded: full or partial cancel / refund
```

Rules:
1. Write the state before every external call.
2. Never call TBC inside a database transaction.
3. Only a definite failure releases a reservation. `unknown` keeps it.
4. Nothing re-executes automatically.
5. Every transition is checked against this table.

**Concurrency.** Check plus reservation happen in one `BEGIN IMMEDIATE` transaction on a single SQLite writer, and the key is re-checked in the `submitting` transaction. Test: two concurrent 70₾ requests with 100₾ left; exactly one reserves.

**Replay.** Single-use carts, `STALE_REQUEST`, idempotency key with the request hash (`IDEMPOTENCY_CONFLICT`), domain-separated signatures.

**Approval.** Bound to the cart hash, rule hash, key, amount and cart expiry. Single use. Hard checks re-run. One pending approval per key.

**Revocation.** Once the revoke commits, there are no new reservations. Reserved but unsent payments are released; held ones are listed for cancel. Removing the card is a separate action.

**Audit and seals.** A signed receipt for every state change, never edited, each with a sequence number. A Merkle root of new receipts goes on Solana devnet once a minute. The console shows each seal as pending or finalized.

**Disputes.** The agent gathers evidence and recommends one of four outcomes. An analyst click executes any refund. Missing or contradictory evidence goes to a human.

**Invariant (adopted verbatim):** no new charge without a valid current authorization, a uniquely bound cart, and an atomic reservation. An uncertain external outcome is never treated as a failure in order to retry or free the budget.

## Revised MVP and time budget

Four people (A: agents and shops; B: bank layer; C: TBC, simulator and Solana; D: web, red team, README). This review adds about 14 person-hours, roughly 3.5 h each. That fits only if the cut list holds.

| Checkpoint | On `main` by then | Owners |
|---|---|---|
| Start + 2 h | Contract with the changes above; every service stubbed; simulator with switches | B, C |
| Day 1 midday | One full purchase on the simulator: rule (button confirm is fine) → key → agent → checks → reservation → hold → receipt | all |
| Day 1 evening | State machine including `unknown`; idempotency conflict; race test; revoke; cart-bound approvals; `SHOP_FLAGGED` hard; `delivery_ref`; seals | B, C, A |
| Day 2 morning | Disputes (recommend + analyst click); refund ledger; ~15 red-team cases with a filter-off column; passkeys (P1); task cap (P1); rule-converter eval | A, B, D |
| Day 2 midday | README (real vs mock, demo vs production); console | D |
| Day 2 afternoon | Freeze; video; two rehearsals | all |

**Cut order:**
1. USDC rail
2. Agent pocket
3. Any-agent signing proxy
4. Rate limits beyond the basics
5. Aggregate multi-key limits
6. Shop key rotation
7. Console extras
8. Task cap
9. Passkeys (fall back to a confirm button)

**Demo:** your seven steps, with one change to step 3. It runs against TBC only for the calls the mentor enables, otherwise against the labeled simulator. Steps 1–5 must work reliably; 6–7 are a bonus.

## Disagreements and questions for reviewer

1. **Pitch framing (C01, section 8).** The jury includes TBC and the bank sector, so "independent authorization gateway" undersells the story they care about: a bank feature that keeps card numbers out of AI systems. We'll pitch "the bank runs it in production; the demo runs merchant-side on TBC Checkout" and say both plainly. Do you see a credibility risk in that?
2. **Liability (C11).** We keep a deterministic table, as card schemes do with chargeback reason codes, but only as a recommendation that an analyst confirms. Acceptable, or do you think any fixed allocation overclaims?
3. **`SHOP_FLAGGED` as hard (C06).** One false positive blocks a shop until an analyst clears it. We prefer that to approval fatigue on manipulated carts. Agree?
4. **Unknown outcomes (C03).** TBC shows no lookup by merchant id. Is "keep it `unknown`, wait for the callback or an analyst" enough, given every charge is a cancellable pre-auth hold that lapses after 30 days?
5. **Priorities (section 6).** Solana seals stay P1, not cut: Solana is a GAIA partner, and a memo transaction once a minute is cheap. Passkeys stay P1 with a confirm-button fallback, since they're our human-in-the-loop mechanism.
6. **Attack suite size.** We'll cut from ~40 to ~15 focused, scripted cases and report only what ran, including sample size.

## Proposed edits to PLAN.md

Applied to `PLAN.md` and `AGENTS.md` on 2026-12-05, after this response was drafted. Section by section:

- **§1:** add "Demo vs production"; soften "a record nobody can change" and "settled in minutes" to "a record no one can quietly change once sealed" and "clear cases settle in minutes, unclear ones go to a person".
- **§2:** AP2 row → "AP2-inspired" with the mapping in C15; "fingerprint approval" → "passkey approval".
- **§3:** "Any AI agent (demo: Claude)" → "AI agent (demo: Claude)"; "rule + fingerprint" → "rule + passkey".
- **§4:**
  - "hold" → "reservation" in the race-safe check, and note that the TBC call happens after the transaction commits.
  - Add the ledger rules from C07 and a Released row.
  - One active rule per customer in the MVP.
  - Default expiry 30 days.
  - Residual risk from C05.
- **§5:**
  - AP2 column per C15.
  - The passkey challenge binding from C08.
  - Domain-separated signatures.
  - **Rewrite the "same-price swaps" paragraph (`9c9184b`).** In an in-rule purchase, the customer never signs the cart (only the shop does), so "swapped after the customer signed" only holds for over-limit approvals. Proposed: "The receipt binds the exact cart, not just the total. If anyone edits a stored cart afterwards, even swapping Uno for a same-priced Nano (both 28₾), the hash no longer matches the shop's signature, the receipt or the seal, and an approval signed for one cart can't pay for another. A budget check alone would miss this. It does not stop a shop from shipping the wrong item; that's a delivery dispute (section 13)."
- **§6:** the agent's identity is fetched first, and one passkey confirmation covers the rule and the agent's public key.
- **§7:** execute returns `payId` and status directly; verify via details; add an `unknown` branch.
- **§8:** the hard/flexible split; `SHOP_FLAGGED`, `IDEMPOTENCY_CONFLICT`, `INVALID_CART` and the `delivery_ref` check; task cap (P1).
- **§9:** what the approval binds; single use; checks re-run; one pending approval per key.
- **§10:** a false flag can be cleared by an analyst.
- **§11:**
  - The state diagram above.
  - Table corrections from the docs: partial capture via completion, partial cancel once per day, callback IPs, split is a separate create route.
  - Mark the "≈100₾ cap, ≈1₾ real charges" claim unverified, and add "no real charges without organizer approval".
- **§12:** revoke ≠ removing the card; what happens to reserved and held payments.
- **§13:** the four outcomes from C11; analyst confirms refunds; soften the `9c9184b` sentence on "the bank's own database".
- **§15:** a "Qedi with filter off" column; report counts and sample size actually run.
- **§16:** new rows for lost TBC response, idempotency conflict, callback for an unknown payment, repeated refund event, and agent tricked into a new address.
- **§17:** delivery labeled simulated; TBC row per the mentor's answer.
- **§20, §21:** checkpoints and cut order above; demo steps per your section 6.
- **§22:** answers that avoid the claims in your section 8.

The team contract (`AGENTS.md`) changes to match:

- `PaymentState` adds `reserved`, `submitting` and `unknown`; `Decision.status` adds `unknown`.
- New reason codes: `IDEMPOTENCY_CONFLICT`, `INVALID_CART`, `APPROVAL_PENDING`, `OVER_TASK_BUDGET`. `SHOP_FLAGGED` becomes hard.
- `Signed<T>` gains a `domain` field.
- `Cart` gains `delivery_ref`.
- The new passkey challenge format.
- New dispute outcomes.
- The fail-closed rule becomes "decline with `INTERNAL` before dispatch; `unknown` after".

## Remaining blockers

**For the TBC mentor:**
1. Is there a test environment, host, test cards or credentials? Does testing charge real money, and is there a cap? If it's real money, we need organizer approval or we stay on the simulator.
2. Can `saveCard`, saved-card execution and `preAuth` be enabled for a test merchant today?
3. Does a callback fire for execute? Does payment details return `merchantPaymentId`? Is there any way to find a payment by our own id?
4. Can a held payment be cancelled in full?
5. Does split work with saved-card execution?

**For the organizers:**
1. Is Solana required or a partner prize?
2. Does a labeled TBC-shaped simulator count as "sandbox payments" if TBC test access isn't possible?
3. Confirm the judging rubric.

**For the team:**
1. Assign the A–D roles.
2. Agree to the contract changes above before the scaffold.
3. Get an Anthropic API key.
4. Check the source of the "≈100₾ cap, ≈1₾ real charges" claim in `9c9184b`.
