# Qedi

**A bank account with customer-controlled, revocable permission for a shopping agent.** Account linking and agent spending permission are separate. The account-payment demo requires no card number, CVV, saved card or recId.

## Run the browser demo

Node 22+, npm, and this account-payment branch are required. Start from its repository root in PowerShell:

```powershell
npm ci
npm run keys
npm run dev -- --isolated
```

Open the printed `urls.web`. `--isolated` uses free loopback ports and a fresh temporary SQLite database, preserving any running team services. On an unused machine, `npm run dev` uses the normal ports (web `http://127.0.0.1:5173`) and persistent `data/`. Both commands automatically select the same account simulator; no manual adapter selection is required.

No bank or LLM credential is needed. Root `.env` is read server-side; existing process environment wins. `.env`, `.keys/`, `data/`, dependencies and build output stay untracked. Leave `ACCOUNT_PAYMENT_MODE=simulator` and `AGENT_MODE=fixture` for this repeatable test. Other account provider modes fail closed.

1. Click **ბანკის ანგარიშის დაკავშირება**. It links a labeled test account with 500 GEL. No agent permission exists yet.
2. Review `agent_demo`, food, Shops A/B, one day, 100 GEL total and per order. Check the confirmation and click **ხარჯვის ნებართვის მიცემა**.
3. Send **კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.** The supported basket is listed on screen. The bank declines 104 GEL (96 + 8 delivery), then the scripted agent searches again and obtains a new 96 GEL cart with free delivery.
4. Read the persisted result: one simulator request, one debit, 404 GEL test balance, `settled`. Click **ხელმოწერის შემოწმება** to verify the exact receipt in the browser and bank.
5. Repeat the same task: no additional provider request/debit. Revoke the permission: new payments stop.

For the bank-confirmation example, before sending a task click **სატესტო ბანკის დამატებითი დასტური შემდეგ გადახდაზე**. The screen displays **ელოდება ბანკში დადასტურებას** with the budget reserved and no debit. **სატესტო ბანკში დადასტურება** represents a separate bank confirmation; it is not an actual TBC consent page.

If the agent restarts, its key is intentionally not stored on disk: revoke and grant a new permission. First inspect any unknown/pending payment. A task left running at a crash is not replayed as a new charge; inspect its bank status instead.

## Repeatable checks

```powershell
npm run check
npm run build -w apps/web
npm run demo:check
npm run demo:check -- --no-alternative
npm run demo:check -- --drop
npm run demo:check -- --confirm
```

Each smoke run starts the normal web, agent, bank, shops and HTTP simulator with fresh state; it calls the browser's Vite proxy routes and records public evidence in the printed temporary `account-smoke.json`. It does not itself automate browser clicks. The manual browser run is recorded in [verification notes](docs/account-verification.md).

Bank regression tests additionally check zero dispatch at the exact 104 GEL rejection, signed-cart changes, invalid delivery/shop/category/expiry, concurrent budget use, foreign provider evidence, lost response plus database reopen, and duplicate submission. Agent tests cover durable task replay, conflicting reuse and interrupted tasks.

Legacy card-flow adapter/offline tests remain separately runnable with `npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts`; those tests are not evidence of this account flow. The old card startup probes and [historical README](docs/legacy-card-readme.md) are not the current startup recipe.

## Optional live agent

Put `ANTHROPIC_API_KEY` in the local root `.env`, set `AGENT_MODE=live`, and use the same startup command. The server alone loads the API key; payment remains simulated. This path uses the existing Anthropic tool loop and can incur API cost. The current baseline requires an API key; Toka's #15 owns the auth-resolution follow-up. A live model is not guaranteed to try the more expensive shop first. No live Anthropic result is claimed for this change.

## What is real and what is simulated

The bank checks, scoped agent key, signatures, atomic SQLite reservation, HTTP/MCP calls, status reconciliation and receipt verification are executable code. Account linking/customer authentication, bank confirmation, funds, stores and the default model are labeled local simulation. `settled` means a confirmed test debit, not a real transfer. This account path performs no card hold or capture.

Real TBC AIS/PIS access is not configured, no real money moves, and no Solana/Rust receipt verification is claimed here. Read [PLAN.md](PLAN.md) for the new flow and [TBC questions](docs/account-payments.md) before replacing the simulator.
