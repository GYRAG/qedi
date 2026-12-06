# Qedi: Solana Track submission

Draft for the Solana Track of the GAIA National AI Hackathon 2026 ([listing](https://superteam.fun/earn/listing/solana-track-gaia-national-ai-hackathon-2026/)), 6 December 2026.

## Summary

Qedi lets an AI agent pay with a bank card under rules the customer sets, without the agent ever seeing the card. Every payment record is sealed on Solana devnet. Once a receipt is sealed, nobody can change, add or remove it without the change showing against the public seal, not even the bank. A receipt that no longer matches its seal sends a dispute to a person instead of an automatic outcome.

Submissions close at about 23:45 Tbilisi time on 6 December 2026. Each section below is one field of the Superteam Earn form, in the form's order.

## Project overview

**Problem.** AI agents can already find and compare products, but paying is where they stop. If you give an agent your card number, you give it unlimited spending, and nothing records what you agreed to. If something goes wrong, nobody can show who is at fault.

**Solution.** Qedi turns a bank card into an agent key: a key with a budget and rules that an agent can pay with, without ever seeing the card.

- **Rules in plain language.** The customer writes a rule in Georgian, for example "up to 100₾ a week on groceries from these three shops". Claude drafts it, code checks it and writes the summary, and the customer confirms the summary with a passkey.
- **An agent key instead of the card.** Every payment carries a shop-signed cart and the agent's signature. The bank checks the rule, reserves the budget in one transaction and places a hold on the saved card.
- **The customer stays in control.** For a cart over the limit, the customer approves that exact cart with a passkey. Revoking the key stops the agent at once.
- **Shop text is untrusted.** Listings are screened for instructions aimed at the agent, and a flagged shop drops out of search.
- **A record nobody can quietly change.** Every payment state writes a signed receipt, and the receipts are sealed on Solana devnet. In a complaint, a fixed table in code recommends who pays, and an analyst confirms before any refund.

**Target users.**

- **Customers** who want an agent to do routine shopping (groceries, pharmacy, household) within limits they set.
- **Banks**, which run Qedi as their own feature for their cardholders.
- **Georgian online shops**, which take agent orders through the checkout they already have, with signed carts in place of disputes over what was ordered.

## Working MVP

`npm run dev` starts the whole system on one machine:

- the customer app and the bank console;
- the bank layer;
- three shops;
- a Claude shopping agent;
- a TBC-shaped card simulator.

The bank seals receipts on Solana devnet every 30 seconds. All 207 automated tests pass (`npm run check`).

| Part | In the MVP |
| --- | --- |
| Rules, agent keys, payment checks, budgets, approvals, receipts, audit log | Real |
| Claude: rule converter, shopping agent, shop-data filter (`claude-opus-5-5`) | Real |
| Passkey confirmations | Real WebAuthn |
| Receipt seal | Real, on Solana devnet |
| Disputes | A table in code recommends who pays, and an analyst confirms. The Claude dispute agent that writes the reasoning is merged ([#40](https://github.com/GYRAG/qedi/pull/40)) and is being connected to the bank. |
| Card payments | A local simulator shaped like TBC Checkout, labelled "simulator" on every call. TBC's sandbox is used only if the mentor enables it. |
| Shops | Three fictional Georgian shops, connected over MCP |

Test funds only: devnet SOL pays the seals, and card payments use simulated amounts.

## Solana integration

Solana is Qedi's neutral record. Every receipt the bank writes is sealed on devnet, and the bank's receipt check and its dispute table both read the seal back.

```mermaid
flowchart LR
  E["Payment event<br/>hold, capture, release, refund"] --> R["Signed receipt<br/>rule and cart hashes, amount, state, seq"]
  R --> M["Merkle root<br/>new receipts, every 30 seconds"]
  M --> S["Solana devnet<br/>memo: seq range and the root"]
  R -- "stored receipts" --> V["Verify a receipt<br/>rebuild the root, compare the memo"]
  S -- "memo read back" --> V
  V -- "matches" --> T["Seal matches<br/>the dispute table decides"]
  V -- "no match or unreadable" --> P["A person decides<br/>the record may be altered"]
```

Each seal covers the receipts written since the last one. A receipt that no longer gives the sealed root sends its dispute to a person.

**How it works**

1. **A signed receipt for every state.** Every change in a payment's state writes a new receipt, signed by the bank with Ed25519.
   - It holds the hash of the customer's rule, the hash of the shop-signed cart, the approval id if there was one, the amount, the state and the card provider's payment id.
   - Receipts are never edited, and each one takes the next sequence number.
2. **A seal every 30 seconds.** The bank takes the receipts written since the last seal and builds one Merkle root from their hashes.
   - It writes the root to devnet through the Memo program, as `qedi-seal:v1:<first seq>-<last seq>:<root>`.
   - Only the sequence range and the root go on chain, never customer data.
3. **Anyone can check a receipt.** `GET /api/receipts/:id/verify` rebuilds the root from the stored receipts and compares it with the memo read back from Solana.
   - It also reports whether the transaction is finalized.
   - The customer app and the console link each seal to Solana Explorer.
4. **Disputes depend on the seal.** In a complaint, the bank checks every receipt of the payment against its seal. If a receipt doesn't match, or the seal can't be read, the case goes to a person instead of getting an automatic outcome.

**How the agents use it.**

- Every payment the shopping agent makes ends in sealed receipts.
- The Claude dispute agent ([#40](https://github.com/GYRAG/qedi/pull/40)) has a `verify_seal` tool. It cites the seal as evidence in its reasoning.

**Why Solana**

- **The bank can't rewrite its own history.** A receipt changed, added or removed after sealing gives a different root from the one on chain, and the seal is public.
- **Gaps show.** Receipts are numbered one by one, so a missing receipt shows up once its range is sealed.
- **Cheap enough to seal everything.** A seal costs 5,000 lamports on devnet, so the bank seals every receipt, not a sample.
- **Devnet only.** The sealer refuses to write to any cluster whose genesis hash isn't devnet's.

**What's next.** In this MVP no money moves on chain: the card payment runs on the bank's rails, and Solana keeps the record. The rule format already reserves a second funding kind, `solana_allowance`, for a USDC allowance on Solana. With it, the same rule and checks would pay in USDC on devnet. That rail isn't built yet.

## On-chain verification

The latest seal is a finalized devnet transaction from 5 December 2026. It seals receipts 1 to 3 of a rehearsal run.

| Field | Value |
| --- | --- |
| Transaction | [66MMdjCa…B1XUST on Solana Explorer](https://explorer.solana.com/tx/66MMdjCaSFKsHQsP298arSwVtT21jwm6oLoqPAQZ6i64Nd2Cx82NZJTqqaJgU3R8gotpZacb7enSwD2Ya5B1XUST?cluster=devnet) |
| Signature | `66MMdjCaSFKsHQsP298arSwVtT21jwm6oLoqPAQZ6i64Nd2Cx82NZJTqqaJgU3R8gotpZacb7enSwD2Ya5B1XUST` |
| Memo | `qedi-seal:v1:1-3:c7cabb6e593d960fd6472c04b3784e8b8c14777d09ed153992a62cb3bb213ee1` |
| Slot, fee | 529882035, 5,000 lamports |
| Sealer account (every seal) | [9BHKRYHPwp7py1kMn6FJQJ1x313kxZjZDL26311QQKB8](https://explorer.solana.com/address/9BHKRYHPwp7py1kMn6FJQJ1x313kxZjZDL26311QQKB8?cluster=devnet) |

**To check it:** open the transaction on Explorer. The Memo program's log shows the seal. Then, against a running bank, call `GET /api/receipts/<receipt id>/verify` for one of the sealed receipts. It answers `ok: true` and `seal: "finalized"` when the stored receipts still give that root.

## Security and failure handling

Plain code makes every money decision. AI reads text and flags suspicious shops, but it can only make a payment stricter, never approve one.

| Threat or failure | What Qedi does |
| --- | --- |
| The agent sees the card | It never does. Only the card provider's page sees the number. The agent holds a key whose secret is shown once and stored only as a SHA-256 hash. |
| A forged or replayed request | Every request carries the agent's Ed25519 signature, a shop-signed cart bound to its exact items, an idempotency key and a timestamp. A request older than 5 minutes is declined. |
| Two payments race for one budget | The budget check and the reservation run in one database transaction. With 100₾ left, two 70₾ payments give one hold and one decline. |
| A cart over the limit | The customer approves that exact cart with a passkey. The approval is single use and covers one cart. |
| The card provider's answer is lost | The payment becomes `unknown`. The budget stays reserved and nothing is resent. A callback, checked against the provider's own record, or an analyst holding the provider's payment id resolves it. |
| A shop listing tries to steer the agent | The filter flags the shop. The shop drops out of search, and any payment to it is declined with `SHOP_FLAGGED`. |
| A stored receipt is changed | It no longer matches its signature or its Solana seal, so any dispute over it goes to a person. |
| A refund | Only after an analyst confirms the recommendation. |

The red-team suite (`npm run redteam`) runs these attacks against the real bank and scores how many reach payment.

## Demo video

The video still has to be recorded. It should run about three minutes, narrated in English, and show the product, the Solana seal and one failure.

Record it on `npm run dev` with a funded sealer (`npm run address -w services/seal`). The rehearsal launcher, `npm run demo`, turns sealing off.

1. **The problem and Qedi in one line.** An agent that can shop but shouldn't hold your card.
2. **The rule.**
   - The customer writes a rule in Georgian.
   - Code shows the summary, and the customer confirms it with a passkey.
   - The key is issued.
3. **A purchase.**
   - Ask the agent: "Buy groceries for the week, up to 60₾".
   - It compares the three shops and pays.
   - The console shows the checks, the hold and the remaining budget.
4. **The failure.**
   - Set the simulator to lose its answer: `POST localhost:4300/admin/next` with `{"outcome":"drop"}`.
   - The next payment shows `unknown`. The budget stays reserved and nothing is resent.
   - The provider's callback, checked against its record, then moves it to `held`.
5. **The seal.**
   - Wait for the next seal, which comes within 30 seconds.
   - Open the payment's receipt and press verify: `ok`, finalized.
   - Open the transaction on Explorer and point at the memo carrying the same root.
6. **Tampering, if there's time to prepare it.**
   - Change one stored receipt in `data/qedi.db`.
   - Verify now fails, and a complaint on that payment goes to a person.
7. **Close.** The repository link and the team.

## Repository

[github.com/GYRAG/qedi](https://github.com/GYRAG/qedi) is public. It holds the source, the README, and the plan with its flows (`PLAN.md`). The architecture overview with diagrams will be in `docs/system/` once it's pushed.

To run it (Node 22):

```
npm ci
npm run keys
npm run address -w services/seal
npm run dev
```

- `npm run keys` writes throwaway dev keys, including the devnet sealer's.
- `npm run address` asks the devnet faucet for 1 SOL. If the faucet refuses, fund the address at faucet.solana.com.
- Claude needs `ant auth login`, or `ANTHROPIC_API_KEY` in `.env`.

Then open http://localhost:5173 for the customer app and http://localhost:5173/console for the bank console. `npm run check` runs the typecheck and the tests.

## Team

| Member | Role | Built |
| --- | --- | --- |
| Gari ([GYRAG](https://github.com/GYRAG)) | Team lead, bank layer | Rules, agent keys, payment checks, budgets, approvals, receipts and the audit log; the agents' MCP server; the shared contracts; the Solana seal |
| Toka ([tokatoka14](https://github.com/tokatoka14)) | AI | Claude rule converter, shop-data filter and dispute agent; the three shops; the shopping agent; the rule-converter evals |
| Aleksandre ([Rook-Rebel](https://github.com/Rook-Rebel)) | Payments rail | TBC Checkout adapter, the card simulator and the callback handler; the integrated demo |
| Tamar ([Asata97](https://github.com/Asata97)) | Product and security testing | The customer app and the bank console, passkeys in the browser, the red-team suite, the README |

Full names still need to be added.

## Before we submit

- [ ] Record the video (Demo video above), in English, on `npm run dev` with sealing on.
- [ ] Put the seal transaction from that recording in On-chain verification, in place of the rehearsal one.
- [ ] Add full names in Team, and have each person check their row.
- [ ] Connect the dispute agent in `services/bank/src/index.ts`, or drop its `verify_seal` from Solana integration.
- [ ] Push the architecture docs (`docs/system/`) and the updated README, so the repository link shows them.
- [ ] Gari submits on Superteam Earn before about 23:45 Tbilisi time on 6 December 2026. It needs a Superteam login.
