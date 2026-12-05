# Isolated hackathon smoke checks

Run these only in a new disposable checkout. Node 22 and npm are required. Nothing here changes the bank, agent, shared contracts, or UI. The launcher chooses free loopback ports before importing the normal service entry points, generates no credentials, and refuses an existing `data/qedi.db`. Existing team services remain running.

## Repeatable offline checks

```powershell
git clone https://github.com/GYRAG/qedi.git qedi-demo-smoke
cd qedi-demo-smoke
git switch codex/demo-smoke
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

For the lost-response variant use `--drop` in another fresh checkout. This probe uses the running bank MCP and real shop services, requires exactly one HTTP hold and zero captures, and checks the preserved budget and identical retry. Database reopen is covered separately by `mcp.test.mts`. Do not run this and the live probe on the same database.

For one live agent request instead, in a second PowerShell terminal at the same checkout:

```powershell
npx tsx integration/smoke/probe.mts
```

This is an **opt-in live Anthropic request** and can incur API cost. It sends exactly `ორი ლიტრი რძე მიყიდე, მიწოდებიანად 100 ლარამდე.` to the actual `/chat` endpoint. Before that it records the fresh agent's `NO_KEY`, creates a clearly labeled test rule/card using the existing bank HTTP fixture approach, and hands its key to `/key`. It never treats that fixture setup as browser/passkey/card-linking evidence. It checks the milk quantity, bank record, shared Ed25519 signature and receipt linkage, then requires one HTTP simulator execution and zero completions. It exits nonzero if the normal startup path fails that requirement. Do not rerun on the same state: use another disposable checkout.

`output/runtime.json`, `trace.jsonl`, `agent-result.json`, and `mcp-{ok,drop}.json` are ignored local evidence. Traces contain model IDs/tool-use IDs, following tool-result IDs, ordered MCP call names/JSON-RPC IDs, selected rail calls, and final public model text. No authorization headers or model thinking blocks are recorded. The browser is checked manually: do not confuse calling `/chat` with submitting from a chat UI.

## Independently observed baseline

Tested PR #12 head: `9c6ff928d2bde0ccee632cda5b88c28d1830fce8`. Squash-merged main: `3d0f888c16c7cf111af77dd7aadd97a7c44d8534` (identical product tree). This includes #13's agent via main `5671fdd2799b04812d1264e43504df5284c9eea5`; Tamar's merged #4 UI is present, but her shopping-chat follow-up was not uploaded at this snapshot.

- Local `npm run check`: 100 tests pass (shared 7, agent 9, bank 54, shops 9, web 21). Web build passes. Existing offline acceptance: 8/8. Additional MCP/reopen checks: 2/2. These are local results; GitHub reported no check runs/status contexts or required branch reviews at merge time.
- Browser first blocker: no shopping chat; card setup is unavailable. Before fixture setup, `/chat` returns 409 `NO_KEY`.
- Actual live endpoint: Anthropic returned HTTP 200 with `model: claude-opus-5-5`. It checked limits, searched milk, compared Shop A and B carts, then called `pay_for_cart`. Bank MCP `request_payment` persisted `held`: 2 x `milk_1l` at 410 tetri + 500 delivery = **1,320 tetri**. There was no over-budget decline in this milk request.
- A clean checkout of merged main repeated this failure without an LLM using `bank-probe.mts` (exit 1). Normal bank entry selected **`mockRail`**, not `TbcRail`: HTTP simulator counters were **0 executions / 0 completions**. `probe.mts` failed its one-provider-hold assertion as intended. A bank record labeled simulator does not prove HTTP dispatch.
- Browser history then showed the same 13.20 GEL basket and **held** status. Receipt signature/linkage passed in the independent Node/shared verifier. The browser Verify button reported the route unavailable. No Rust or Solana verification ran. The model's final wording said it bought the milk; it did not distinguish held from captured. Toka owns that wording follow-up.
- Gari owns normal startup `createRail()` wiring and server-side fixture funding, plus receipt verification/API setup. Tamar owns browser chat/key handoff. #15 contains Toka's separate agent follow-ups; this test PR does not merge or modify them.

The selected adapter is tested and merged, but this snapshot is **not a complete browser-to-HTTP-simulator demo**. Rerun the normal startup diagnostic after Gari's wiring lands. Do not count the fixture tests and the live mockRail request as one end-to-end payment.
