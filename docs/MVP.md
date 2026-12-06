# Qedi MVP

[PR #45](https://github.com/GYRAG/qedi/pull/45) publishes the selected #31 integration, the #44 artwork, and the Georgian customer redesign. Original contributor PRs retain their history.

## Source map

| Component | Source |
| --- | --- |
| Customer website and bank console | `apps/web/` |
| Galio/Mersad fonts, design references and tokens | `docs/design-system/` |
| Folded-paper illustrations | `apps/web/public/art/qedi/` |
| TypeScript payment engine, authority, SQLite ledger and signed receipts | `services/bank/` |
| TBC Rail adapter and HTTP simulator | `services/bank/src/rails/` |
| Claude shopping adapter, tool loop and offline fixture | `services/agent/` |
| Three merchant MCP services and signed catalogs/carts | `services/shops/` |
| Receipt fingerprints, Merkle proofs and optional Devnet sealing | `services/seal/` |
| Shared contracts, signing and money helpers | `packages/shared/` |
| Isolated demo and compatibility checks | `integration/smoke/` |

The running MVP uses the TypeScript bank and seal services. The earlier standalone Rust receipt prototype is not a runtime dependency of this selected integration; no Rust execution is claimed.

## Fresh Windows checkout

Requires Node 22 or newer. No bank credential or model API key is needed for the offline path:

```powershell
git clone https://github.com/GYRAG/qedi.git qedi-demo
Set-Location qedi-demo
npm ci
npm run keys
npm run demo -- --fixture --demo-confirmation
```

Open the printed `urls.web`. The launcher uses free ports, a fresh SQLite database, normal service entry points and the HTTP simulator. It refuses an existing database. Use another fresh clone for a repeat rehearsal.

1. Click **დემოში შესვლა**, then **ანგარიშის მიბმა**. The demo sign-in stands in for the bank's own sign-in; passkey sign-in is off in this mode. Linking establishes simulated funding only, not spending permission. Account wording is a presentation change; the saved-card payment contract is unchanged.
2. Click **წესის შექმნა** and select the suggested rule: `სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Review the summary and confirm with the labeled demo button. The first click detects the fallback; the next confirms.
3. Send `კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.` The offline fixture compares signed offers and selects the supported **93.20 GEL** delivered basket. This does not prove live-model reasoning or an initial bank decline.
4. Open the payment. **თანხა დაბლოკილია** means held, not paid. Click **მიწოდების სიმულაცია და ჩამოჭრა** to simulate delivery and capture.
5. Click **შემოწმება** to verify the receipt. **იმავე დავალების უსაფრთხოდ გამეორება** reuses the task ID; sending identical text as a new task is a different operation.
6. **დემოს პარამეტრები** controls the next simulator outcome. It does not change customer spending permission.

## Live model and optional storefront

Replace the last startup command to use the live adapter:

```powershell
npm run demo -- --demo-confirmation --env-file C:\private\.env
```

Only the server reads `ANTHROPIC_API_KEY`. Missing credentials stop startup clearly. Payments and delivery remain simulated.

The optional **49 GEL Qedi Tech** rehearsal needs Toka's separately versioned storefront. Its pinned source and exact extra checkout command are in [STOREFRONT.md](./integration/STOREFRONT.md). The normal three-shop weekly demo above is self-contained. Its catalog is not the Qedi Tech catalog.

## Simulator controls and optional services

The bank's `TBC_MODE=mock` adapter uses the local HTTP simulator. In the customer app, **დემოს პარამეტრები** changes the next provider response. With `drop`, the simulator records the hold and loses the response. A callback prompts the bank to fetch the payment details. With `drop_no_callback`, an analyst must supply the provider reference before the bank can reconcile. Until then the reservation stays in place. See the [rail guide](../services/bank/src/rails/README.md) for the HTTP controls and full list of outcomes.

In fixed-port development, `QEDI_SHOP_FILTER=on` runs code rules followed by Claude. Use `rules` for a code-only comparison or `off` for the filter-off demonstration. Fixture mode uses code rules by default. Bank authorization checks run in all three settings.

To exercise devnet seals, use normal development startup with a funded devnet sealer, live agent mode and demo confirmation disabled. The bank attempts a seal every 30 seconds. The command `npm run address -w services/seal` prints the sealer address and requests devnet SOL. The isolated fixture walkthrough verifies the receipt locally and leaves the seal pending.

## Verification commands

```powershell
npm run check
npm run build -w apps/web
npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts
```

After the fixture launcher starts in a fresh checkout, another terminal can run:

```powershell
npx tsx integration/smoke/customer-probe.mts
```

The probe mutates only that disposable state. It checks the 104 GEL authorization decline, purchase/capture, retries, cancellation, callback recovery, lost-callback reconciliation and revocation. Use a separate fresh checkout for a first-time browser walkthrough.

Signatures and payment checks are real local code. Funds, saved funding details, delivery and the offline rule/shopping scripts are simulated. Sealing is disabled by the isolated launcher: a valid local receipt is not a Solana seal. Offline checks do not exercise live Anthropic, TBC sandbox or Devnet.
