# Isolated hackathon smoke checks

Run these only in a new disposable checkout. Node 22 and npm are required. Nothing here changes the bank, agent, shared contracts, or UI. The launcher chooses free loopback ports before importing the normal service entry points, generates no credentials, and refuses an existing `data/qedi.db`. Existing team services remain running.

## Repeatable offline checks

```powershell
git clone https://github.com/GYRAG/qedi.git qedi-demo-smoke
cd qedi-demo-smoke
git switch codex/callback-loss-smoke
npm ci
npm run keys
npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts
```

The offline wrapper runs the existing eight agent acceptance tests, without changing them, on free ports. That suite uses its scripted model and in-process fake rail. The two additional MCP tests use the existing bank fixture keys/cart/authorization, a **fresh SQLite file**, authenticated bank MCP, explicitly injected `TbcRail`, and the HTTP simulator. They check a 9,600-tetri hold and a lost response, each followed by identical retry and database close/reopen. Expected: one provider execution, zero completions; `held` or `unknown` respectively, 400 tetri remaining, no second dispatch, valid bank receipt signature, matching payment/cart/amount/state. Test SQLite files remain in the OS temporary directory for inspection.

This explicit adapter injection does **not** prove normal bank startup selects the adapter. That distinction is deliberate.

## Browser and real agent diagnostic

In the same fresh checkout, start the normal service entry points with isolated ports:

```powershell
$env:TBC_MODE = 'mock'
npx tsx integration/smoke/serve.mts
```

Open the printed `urls.web`. This uses the real API adapter, not the web's fixture data. A real agent request requires `ANTHROPIC_API_KEY` in the server environment. Alternatively supply `--env-file C:\path\to\private\.env`; only that key is read into server memory, existing environment wins, and no file/key is copied or printed. Do not commit `.env` or generated `.keys/`, `data/`, or `output/`.

To test only normal startup without any model/API credits, use a second PowerShell terminal:

```powershell
npx tsx integration/smoke/bank-probe.mts
```

Use a fresh disposable checkout/database for each scenario:

```powershell
# Lost execution response; the normal callback independently checks details and recovers held.
npx tsx integration/smoke/bank-probe.mts --drop
# Lost execution response AND automatic callback; stays unknown with its reservation.
npx tsx integration/smoke/bank-probe.mts --drop-no-callback
# Same lost-callback scenario, then an analyst reconciles held with the exact provider reference.
npx tsx integration/smoke/bank-probe.mts --drop-no-callback --reconcile-held
```

Each probe uses the normal running bank MCP and real shop services, requires exactly one HTTP hold and zero captures, and verifies the receipt and 1,320-tetri reservation (8,680 remaining). `--drop` waits up to five seconds for the callback; it distinguishes the first Decision from the latest bank state. Replaying an operation must keep its payment ID and dispatch count; its status may legitimately advance from `unknown` to `approved` after reconciliation. `--drop-no-callback` additionally requires zero callbacks and `unknown`. The optional analyst step uses the simulator-only `/admin/payments` lookup to obtain its reference; **TBC does not provide that lookup**. The bank still verifies the supplied record before marking held. This is status reconciliation, not Qedi over-limit approval or bank SCA.

Database reopen is covered separately by `mcp.test.mts`. Do not run multiple probes or the live probe on the same database. Evidence is saved as `output/startup-result.json` and, for the optional analyst step, `output/reconcile-result.json`.

For one live agent request instead, in a second PowerShell terminal at the same checkout:

```powershell
npx tsx integration/smoke/probe.mts
```

This is an **opt-in live Anthropic request** and can incur API cost. It sends exactly `ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.` to the actual `/chat` endpoint. Before that it records the fresh agent's `NO_KEY`, creates a clearly labeled test rule/card using the existing bank HTTP fixture approach, and hands its key to `/key`. It never treats that fixture setup as browser/passkey/card-linking evidence. It checks the milk quantity, bank record, shared Ed25519 signature and receipt linkage, then requires one HTTP simulator execution and zero completions. It exits nonzero if the normal startup path fails that requirement. Do not rerun on the same state: use another disposable checkout.

`output/runtime.json`, `trace.jsonl`, `agent-result.json`, and `mcp-{ok,drop}.json` are ignored local evidence. Traces contain model IDs/tool-use IDs, following tool-result IDs, ordered MCP call names/JSON-RPC IDs, selected rail calls, and final public model text. No authorization headers or model thinking blocks are recorded. The browser is checked manually: do not confuse calling `/chat` with submitting from a chat UI.

## Independently observed baseline

The historical baseline below predates #19. The current follow-up is based on #19
`a6822816042f92d19a80cc43dae09ef425911218`, which selects `TbcRail` and mounts the callback.
It changes only the simulator, its regression and this probe/documentation, not bank authorization.

Tested PR #12 head: `9c6ff928d2bde0ccee632cda5b88c28d1830fce8`. Squash-merged main: `3d0f888c16c7cf111af77dd7aadd97a7c44d8534` (identical product tree). This includes #13's agent via main `5671fdd2799b04812d1264e43504df5284c9eea5`; Tamar's merged #4 UI is present, but her shopping-chat follow-up was not uploaded at this snapshot.

- Local `npm run check`: 100 tests pass (shared 7, agent 9, bank 54, shops 9, web 21). Web build passes. Existing offline acceptance: 8/8. Additional MCP/reopen checks: 2/2. These are local results; GitHub reported no check runs/status contexts or required branch reviews at merge time.
- Browser first blocker: no shopping chat; card setup is unavailable. Before fixture setup, `/chat` returns 409 `NO_KEY`.
- Actual live endpoint: Anthropic returned HTTP 200 with `model: claude-opus-5-5`. It checked limits, searched milk, compared Shop A and B carts, then called `pay_for_cart`. Bank MCP `request_payment` persisted `held`: 2 x `milk_1l` at 410 tetri + 500 delivery = **1,320 tetri**. There was no over-budget decline in this milk request.
- A clean checkout of merged main repeated this failure without an LLM using `bank-probe.mts` (exit 1). Normal bank entry selected **`mockRail`**, not `TbcRail`: HTTP simulator counters were **0 executions / 0 completions**. `probe.mts` failed its one-provider-hold assertion as intended. A bank record labeled simulator does not prove HTTP dispatch.
- Browser history then showed the same 13.20 GEL basket and **held** status. Receipt signature/linkage passed in the independent Node/shared verifier. The browser Verify button reported the route unavailable. No Rust or Solana verification ran. The model's final wording said it bought the milk; it did not distinguish held from captured. Toka owns that wording follow-up.
- Gari owns normal startup `createRail()` wiring and server-side fixture funding, plus receipt verification/API setup. Tamar owns browser chat/key handoff. #15 contains Toka's separate agent follow-ups; this test PR does not merge or modify them.

The selected adapter is tested and merged, but this snapshot is **not a complete browser-to-HTTP-simulator demo**. Rerun the normal startup diagnostic after Gari's wiring lands. Do not count the fixture tests and the live mockRail request as one end-to-end payment.

## Saved-card bank acceptance and receipt digest

Use a fresh checkout with Node 22 and PowerShell. All payment amounts below are simulator funds.

```powershell
npm.cmd ci
npm.cmd run keys
npm.cmd exec -- tsx --test integration/smoke/mcp.test.mts
npm.cmd run demo -- --fixture --demo-confirmation
```

The MCP test seeds an isolated shop-signed 96 GEL cart. A fresh 100 GEL budget
rejects 104 GEL including delivery with zero provider requests. In a separate
database the 96 GEL purchase leaves 4 GEL available before the provider call,
while held and after capture. A simulated wrong-item report leads to a refund
recommendation. The analyst confirmation restores the budget to 100 GEL once.
The lost-response run reopens SQLite and replays the same request.

Keep the server running. In a second terminal in the same checkout, run:

```powershell
npm.cmd exec -- tsx integration/smoke/customer-probe.mts
npm.cmd exec -- tsx integration/smoke/receipt-anchor.mts
```

The customer probe seeds the normal shopping fixture through the web endpoints.
Its cheaper weekly basket costs 93.20 GEL delivered. Open the printed web URL
and check the captured purchase under History. The final command checks the
persisted receipt against the bank signing key, cart and payment, then prints
the SHA-256 digest of the canonical signed receipt. It works offline.

With a funded Devnet sealer, append `--publish` to the receipt-anchor command
to publish just that digest as a Memo. It prints the transaction signature in
an Explorer URL and checks the memo at finality. To verify the same transaction
again, use `--verify-tx <signature>`. The regular bank sealer continues to use
the existing batch format. Both modes keep cart and customer details off-chain.
