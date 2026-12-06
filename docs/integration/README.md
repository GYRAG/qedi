# Saved-card hackathon integration

This file records the historical #31 test integration and its evidence. The approved publication of the integrated MVP is tracked in [#45](https://github.com/GYRAG/qedi/pull/45); use [the current MVP guide](../MVP.md) for startup. It combines the selected card flow; account payments remain parked. Original contributor PRs and history are preserved. Each owner lands their own reviewed changes; the bank order is #19 → #20 → #24 → #30 → #32. Integration-only changes are identified by owner in the PR.

## Windows startup

Use Node 22 and a new folder. Keep the team's existing services running:

```powershell
git clone --branch main https://github.com/GYRAG/qedi.git qedi-judging-demo
cd qedi-judging-demo
npm ci
npm run keys
npm run demo -- --fixture --demo-confirmation
```

Open the printed `urls.web` (free localhost port). Console: append `/console`. The launcher imports the normal service entry points with isolated ports, uses a fresh SQLite file, and refuses a pre-existing database. For another clean run use another clone. Do not delete another checkout's data or stop its services.

For the intended live Claude experience, use the same fresh-clone steps, replacing the last command:

```powershell
npm run demo -- --demo-confirmation --env-file C:\private\.env
```

The local file must contain `ANTHROPIC_API_KEY`; its value is not printed, copied, or sent to the browser. An existing environment variable takes precedence. The server refuses live startup without a key. Both rule drafting and shopping can use API credits. Payments always remain simulated. Omit `--demo-confirmation` to use the registered-passkey flow instead; that requires a real browser authenticator. A Qedi rule/exception confirmation is not bank payment confirmation.

The regular `npm run dev` also starts the real API client and `TbcRail`; it uses the shared fixed ports. For offline mode, local `.env` needs `TBC_MODE=mock`, `AGENT_MODE=fixture`, `QEDI_DEMO_CONFIRMATION=1`. Never commit `.env`, `.keys`, `data` or raw traces.

## 60-second judging script

1. Point out the simulator/model/confirmation labels. Click **ანგარიშის მიბმა**. No spending permission exists yet.
2. Click **ახალი წესი**, enter exactly `სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Review the bank-written summary: 500 total, 100 per order, food, expiry, agent_demo. In demo-button mode the first click discovers the fallback; the second visibly confirms it. Click **მზადაა** after the key reaches the agent.
3. Open **აგენტი** and send `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` In fixture mode the script compares the real shop-signed quotes: A 104.00, B 93.20 (88.20 goods + 5 delivery). It selects B; it does not pretend the bank declined A in this chat run.
4. Open the payment. It says **თანხა დაბლოკილია**. The operator clicks **მიწოდების სიმულაცია და ჩამოჭრა**: the shop sends a signed delivery event, the bank captures, the screen says **გადახდილია**. Click **შემოწმება** for signature and payment/cart verification. No Solana seal is written.
5. The same-task retry button replays the original result; payment history shows the latest state. Sending identical text with Send starts a *new* task. A separate held task can be cancelled; show **თანხა თავისუფალია**.

The available figure is the **Qedi spending budget**, not a retrieved bank-card balance. A 93.20 capture leaves 406.80 of the 500.00 rule. Live requests can choose a different supported basket and price; report the observed quote rather than claiming the fixture story was model reasoning.

## Reproducible checks

```powershell
npm run check
npm run build -w apps/web
npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts
```

With a fresh fixture launcher still running, a second terminal in that clone can run:

```powershell
npx tsx integration/smoke/customer-probe.mts
```

This uses the same Vite proxy, setup, draft, chat, payment and receipt routes. It checks linking grants no authority, a direct 104.00 MCP request declines with zero holds, a 93.20 chat purchase captures once, task and delivery retries dispatch nothing, cancellation restores budget, callback recovery, `drop_no_callback`, exact-reference reconciliation, a 90 GEL task and revocation. It writes ignored `integration/smoke/output/customer-result.json`. It is HTTP automation, not a browser test. Existing MCP tests separately close/reopen SQLite and check the retained reservation and one dispatch.

## Recovery and owner decisions

The demo controls set the simulator's next outcome. `drop` loses the response but sends a callback; the bank fetches provider details and recovers. `drop_no_callback` stays unknown with its reservation. The console can obtain an exact reference from a **simulator-only** lookup and then ask the bank to reconcile against provider details. This is operator intervention, not a TBC lookup capability or autonomous agent recovery.

Both the console and bank now refuse reconciliation without a reference, following [Gari's decision in #32](https://github.com/GYRAG/qedi/pull/32). A direct HTTP decline without an ID returns 400 `INVALID_REQUEST`, stays `unknown` and retains the reservation. The smoke tests this before checked reconciliation. Analyst routes and first credential enrollment are still demo-trusted, not production authentication.

The [93.20 versus 96 GEL question](https://github.com/GYRAG/qedi/pull/22#issuecomment-7444693638) is still open. No delivery-slot tool or price change was added. No account-payment contract or account rail is integrated. From #22 only its task-replay guard and sanitized transport error pattern were reused; customer-session/CSRF code was not transplanted after Gari's correction. No shared payment contract was changed.

## Sources preserved

| Work | Exact source head |
| --- | --- |
| Bank startup #19 | `a6822816042f92d19a80cc43dae09ef425911218` |
| Qedi over-limit approval #20 | `9d38ffb8ebb30ae91fd84297ac081f269349f1cc` |
| Capture/cancel #24 | `ef063bc01601c650d75b98e57e30ec969ec24c08` |
| Passkey checks #30 (includes #19/#20/#24 stack) | `a3ceab05137e89471667f886108d872cebe308a5` |
| Callback-loss #29 (Draft, stacked on #19; Gari said “Good to merge after #19” in an issue comment; no submitted GitHub review) | `7f548bec8d01f4e8ab0c7d2a397f4fc0cfdc4eda` |
| Bank follow-ups #32 | `4fd9e81fe22546c01a13cac5dbb6dba558242afd` |
| Agent fixes #15 | `95dbe47dbf1b43871aaccfcdf4977508bd191a5f` |
| Tamar passkey fallback #23 | `9771e93ca46aa01ce166a523e91cc07c3949b1b4` |
| Tamar chat #25 | `802b67069a4ddf279b6fd92d8f4168087618c6f9` |
| Tamar console #26 | `e7270b92e43af07d4801e74e8e31181e506366d7` |
| Tamar red-team #27 | `c117fe52e65e07c71b8249f1f66afcc547b3ad88` |
| Tamar documentation #28 | `e20ea2ad753a050c9f3b7d68339f4a6cb5b462ac` |

Galio headings/amounts, Mersad text, Georgian copy, explicit payment labels and reduced-motion CSS are retained from the design kit. Confirmation amounts do not count up. Mobile layout was inspected at 390 × 844 with no horizontal overflow. Reduced-motion styles were inspected; a real OS accessibility toggle was not exercised.

## Observed results (local, not GitHub CI)

Clean-source automated run: `5c111a232b39753f00c11396ad2705ac6fcd37f7`, including #32. Live browser run: `a23308b7f158550fb05e421c07a207a0f35ebe1d`, before #32. The subsequent bank follow-up was retested offline; no second paid model journey was silently substituted. All funds were simulated.

| Check | Observed result | Evidence |
| --- | --- | --- |
| Repository check | 148 tests, zero failures: shared 7, agent 15, bank 73, shops 9, web 42, redteam 2; type checks pass | `npm run check` |
| Build | Pass; bundled Galio/Mersad. Vite reports a non-blocking deprecated config-loader warning | `npm run build -w apps/web` |
| Existing compatibility | 10/10 offline acceptance and authenticated MCP/SQLite-reopen tests | `integration/smoke/{offline,mcp}.test.mts` |
| Weekly fixture purchase | 9,320 tetri; one hold → one capture; 40,680 remaining from a 50,000 rule | [fixture evidence](./fixture-evidence.json), `success-held`, `success-captured` |
| Direct over-limit check | 10,400 tetri declined by Qedi; zero provider holds | Same file, `over_limit`; this decline is separate from the fixture model's quote comparison |
| Task/capture retry | Still one hold/one capture; same budget; cached task result is historical | Same file, `retry` |
| Cancellation | Separate 9,320 hold released; zero captures for it; 40,680 remaining | Same file, `cancellation`; also exercised in the browser |
| Lost response with callback | `unknown` receipt then checked `held`; one hold/zero captures | Same file, `drop` |
| Lost response and callback | `unknown`, 9,320 still reserved; retry adds zero holds. Missing-ID decline rejected 400. Exact-reference reconcile → `held`, same budget | Same file, `drop_no_callback`, `missing_reference`, `checked-reconciliation`; browser console also exercised |
| Bank DB reopen | 9,600 hold remains `held` or `unknown`, 400 remaining; no second dispatch | Existing `mcp.test.mts`, separate fixture/explicit-adapter test, not the browser task |
| Revoked key / lower task cap | New payment blocked after revoke; 90 GEL fixture task submits no payment | Same file, `revoked`, `lower_budget` |
| Live browser customer journey | Rule converter and shopping model returned HTTP 200 as `claude-opus-5-5`. Agent compared three shops for 2 × 1 L milk and selected 1,320 tetri including 500 delivery. One HTTP hold, then one capture after the operator simulated delivery | [live evidence](./live-evidence.json); payment `pay_929d55e9-6d7f-411a-ae43-73752934bdb1` |
| Receipt | Bank Ed25519 and browser WebCrypto verification passed; payment ID, cart hash, amount and captured state match. SQLite check also matched the persisted rule hash. Tampered amount/cart/state fail tests | Live/fixture receipts and `apps/web/src/receipt.test.ts` |
| Registered passkey | Even explicit demo mode rejects assertion-free grant once a credential exists | `services/bank/src/hackathon.test.ts`; real authenticator untested |

Signing is real local Ed25519. Required verify response fields are present: `ok`, `merkle_root`, `solana_tx`, `seal`; no external seal exists, so strings are empty and seal is pending. The additive `receipt`, `public_key`, `signature_valid`, `binding_valid` response fields enable browser verification and require Gari's API review before landing. No `packages/shared` contract was edited. The public key comes from the same local bank origin; this is not an independently anchored bank identity or blockchain proof.

The test-only changes still need owner adoption: **Gari** — simulator card setup, receipt endpoint, delivery/evidence controls; **Toka** — ChatJobs/replay, safe error response, held wording, optional fixtures; **Tamar** — real API default, retry button, WebCrypto verification, passkey recovery errors and explicit capture/reconcile labels. The launcher, evidence and rehearsal recipe stay with this integration test. `GET /api/shops` is available in #32; replacing the console's historical flag-feed view remains Tamar's separate follow-up. #14's classifier, production card linking, bank SCA, disputes and Solana sealing are not demonstrated here.

### Desktop and mobile: the same live-selected, captured purchase

![Desktop captured purchase and verified receipt](./desktop-live-captured.jpg)

![Mobile captured purchase and verified receipt](./mobile-live-captured.jpg)
