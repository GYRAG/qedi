# Hosted demo

The public demo runs in two places:

| Part | Where | What |
|---|---|---|
| Web app (`apps/web`) | Vercel, from [`vercel.json`](../vercel.json) | The built customer app and console. `/api/*` and `/agent/*` are forwarded to the backend, in place of Vite's local proxy. |
| Backend ([`server.mts`](server.mts)) | One container ([`Dockerfile`](Dockerfile)) with a persistent volume | The TBC simulator, the bank, the three shops and the demo agent on their usual `127.0.0.1` ports, exactly as `npm run dev` starts them, behind one public gateway ([`gateway.ts`](gateway.ts)) on `$PORT`. |

Everything runs on the **TBC simulator** (`TBC_MODE=mock`): no TBC credentials are read, and no request reaches a bank.

## What the gateway allows

The gateway is the backend's only public port. A request passes only if:

1. **It came through Vercel.** Vercel sets the `x-qedi-proxy-secret` header on every forwarded request (`vercel.json`); a visitor can't set or override it. Anything else gets 403.
2. **Its route is listed** in `gateway.ts`. `/mcp`, `/shop-events`, `/tbc/callback` and the shops' and simulator's `/admin` routes stay on `127.0.0.1`.
3. **The page is one of the demo's sites** (`QEDI_PUBLIC_ORIGINS`). The bank then sees its usual local origin, so its own check keeps working. The host's `x-forwarded-host` can't be used for this: Railway's edge replaces it.
4. **The visitor is signed in** to the demo, except for signing in itself, `GET /api/demo`, the simulator's request counters and the console's reads (payments, shops, disputes, receipt checks, the event feed), which the bank leaves open too. The customer app's demo panel, which picks the simulator's next scenario, needs only a session: like the one demo customer, the simulator is shared by every visitor.
5. **Analyst actions carry the operator token** (`x-qedi-operator-token`): reconcile, unflag, dispute confirm and the simulator's evidence lookup. Without `QEDI_OPERATOR_TOKEN` set they are closed.
6. **Routes that call Claude are within the limits**: the agent chat, rule drafting and dispute filing. The defaults are 15 calls per visitor per hour and 60 a day for everyone, and the day's count survives restarts. A visitor is told apart by the address Vercel forwards, which a visitor can sometimes forge, so only the daily limit is firm. Past a limit the answer is 429 `DEMO_VISITOR_LIMIT` or `DEMO_DAILY_LIMIT`, with `Retry-After`. Without `ANTHROPIC_API_KEY` nothing calls Claude, so nothing is counted.

Passkeys are bound to `http://localhost:5173` (AGENTS.md §5), so the hosted demo confirms rules and approvals with the app's labeled demo button (`QEDI_DEMO_CONFIRMATION=1`, set by `server.mts`).

## Settings

On the backend host:

| Variable | Value |
|---|---|
| `QEDI_PROXY_SECRET` | A long random value. Must equal the Vercel project's `QEDI_PROXY_SECRET`. |
| `QEDI_PUBLIC_ORIGINS` | The demo's sites, comma-separated. A leading `*` covers one DNS label, for Vercel's preview addresses: `https://qedi.vercel.app,https://*-alex-0x1s-projects.vercel.app,https://qedi.llc.ge`. |
| `ANTHROPIC_API_KEY` | For the live agent. Without it the demo starts on the labeled offline fixture, and `GET /api/demo` says `fixture`. |
| `QEDI_OPERATOR_TOKEN` | Optional. Opens the operator routes to requests that carry it. |
| `QEDI_MODEL_CALLS_PER_VISITOR_HOUR`, `QEDI_MODEL_CALLS_PER_DAY` | Optional. The limits above. |
| `QEDI_COMMIT` | Optional. The commit shown by `GET /health`. |

The Dockerfile sets `TBC_MODE=mock`, `PORT=8080` and `QEDI_PERSIST_DIR=/data`. Mount the persistent volume at `/data`: it holds `data/` (the SQLite database, chat tasks, the limit counter) and `.keys/` (the signing keys, made on the first start and kept). A restart or a new deploy keeps payments, receipts and the keys that signed them.

On Vercel: `QEDI_PROXY_SECRET`, and the backend's host in `vercel.json`.

## Deploy

```powershell
railway up --service qedi-backend
npx vercel deploy
```

Check the backend with `GET https://<backend>/health`.

## Custom domain

`qedi.llc.ge` is added to the Vercel project but not served yet. It needs two DNS records:

- An `A` record for `qedi.llc.ge` with the address the project's **Settings > Domains** shows. A CNAME can't sit at the top of the domain's own zone.
- Vercel's ownership check: a `TXT` record at `_vercel.llc.ge`. Vercel treats `llc.ge` as the domain's apex, but `llc.ge` belongs to the `.ge` registry, so the domain's owner can't add records there. Until Vercel verifies the domain another way, the demo stays on `https://qedi.vercel.app`.

## Run it locally

```powershell
$env:QEDI_ALLOW_DIRECT = "1"; $env:QEDI_PERSIST_DIR = "$PWD\..\qedi-persist"; npx tsx deploy/server.mts
```

`QEDI_ALLOW_DIRECT=1` accepts requests without Vercel in front, so the gateway then listens on `127.0.0.1` only.

## Known limits

- The simulator keeps its payments in memory. A payment held before a restart can't be captured afterwards; the bank still shows it, with its receipts.
- One demo customer and one agent serve every visitor, as in the local demo.
- Receipts aren't sealed on Solana in the hosted demo (`seal: pending`).
