# Qedi design refinement — exact-commit rehearsal

Application commit: **[`69bccb33baaf1bbf64d149a9c3acca3c01d76ab2`](https://github.com/GYRAG/qedi/commit/69bccb33baaf1bbf64d149a9c3acca3c01d76ab2)**. PR #31 remains **Draft, test-only, not merged**. This evidence-only branch does not change the application head.

The app was installed, checked, built and rehearsed from a clean isolated checkout. The live sequence below is from **one request** in that checkout, not stitched together from earlier trials. Earlier pre-merge trials are excluded. An interrupted browser trial also confirmed that closing the tab loses the in-memory chat transcript; payment history remains durable. Keep the rehearsal tab open for the same-task retry.

## Design sources and preserved work

- Gari's [selected saved-card direction](https://github.com/GYRAG/qedi/pull/21#issuecomment-7444433156), [review](https://github.com/GYRAG/qedi/pull/22#issuecomment-7444443400), and [Draft/ownership instruction](https://github.com/GYRAG/qedi/pull/31#issuecomment-7445021221).
- The shipped `docs/design-system` kit: Galio headings/amounts, Mersad body text, paper/ink/cobalt/lime/lilac palette, existing shapes, navigation and Georgian-first screens. No new font, dependency, product photo or payment contract.
- Baseline PR head was `5a16edb52eb896192549ee4151f7fcefa7e09717`. Claude's nine uncommitted candidate files were **not** on that head; they were copied and hash-verified into a separate checkout. [Snapshot hashes](candidate-snapshot.json). The original candidate checkout was unchanged when checked before push.
- Preserved Claude's stable payment banner, busy-button behavior and receipt-ID-bound verification. A late check of a held receipt cannot certify the later capture receipt.
- Main advanced during the work. Included `8d7fb3a` (#38 released-payment chat fix, #41 passkey recovery/confirmation method, #43 README), then `09c58998f956cf0980bc43bc6df287a4b52e83b9` (#42 console/disputes). Merge resolutions retain the owners' behavior. Confirmation storage now uses Tamar's method helper; the extra regression still checks rejected grants and mocked assertions.

## Three visible improvements

1. **Rule review:** one primary cobalt allowance, 500 ₾ for electronics, with a subordinate 100 ₾ per-order cap including delivery. The consequence and confirmation controls stay together while the detailed bank summary scrolls. The final small-width correction prevents the allowance card from being compressed.
2. **Conversation:** the signed cart is readable inside the bank decision: mixed-script product/quantity, right-aligned 39 ₾, 10 ₾ delivery, 49 ₾ total. Completed tool details and historical answers can be expanded. Safe repeat presents the existing payment/receipt and 451 ₾ allowance instead of another identical offer.
3. **Payment → receipt:** the same identity and 49 ₾ geometry are preserved, while the actual held/captured state changes the written status and marker. A fine perforation opens into a restrained receipt with the same payment reference. The receipt reveals only from actual captured state; the amount does not animate.

## Paired screenshots

Before = Claude's local design candidate on baseline `5a16edb` plus the nine snapshotted files. After = the exact application commit above. Each payment pair uses the same viewport, state and dialog scroll position (top); IDs/times differ because each run starts fresh. Screenshots were inspected, not merely generated. The in-app browser saved desktop rasters cropped at the right edge (before: 1199×720; after: 1142×720) despite the verified 1280×720 CSS viewport. The full payment card is visible in both; this is not a pixel-exact full-viewport image comparison. Phone pairs are native 390×844. No screenshots were resized or edited.

| Screen | Before | After |
|---|---|---|
| Rule · 390×844 | [before](before-rule-390.jpg) | [after](after-rule-390.jpg) |
| Rule · 1280×720 | [before](before-rule-1280.jpg) | [after](after-rule-1280.jpg) |
| Held · 390×844 | [before](before-held-390.jpg) | [after](after-held-390.jpg) |
| Paid · 390×844 | [before](before-paid-390.jpg) | [after](after-paid-390.jpg) |
| Held · 1280×720 | [before](before-held-1280.jpg) | [after](after-held-1280.jpg) |
| Paid · 1280×720 | [before](before-paid-1280.jpg) | [after](after-paid-1280.jpg) |
| Verified receipt | — | [390](after-verified-390.jpg) · [1280](after-verified-1280.jpg) |
| Safe repeat / 451 ₾ | — | [390](after-retry-390.jpg) · [1280](after-retry-1280.jpg) |

Actual UI inspected at **360×800, 390×844, 768×1024, 1280×720, 1440×900**: long product names, final chat text, receipt IDs, dialog scrolling and reachable controls. No horizontal document/dialog overflow in recorded checks. Tab gives a visible cobalt focus outline; Enter verifies the receipt. Loading and disabled controls were inspected; existing API/error tests passed. No forced network outage was introduced in the live rehearsal.

[Geometry](geometry.json) confirms identical amount/order rectangles at 390 and 1280 with dialog scrollTop 0. Switching viewport and locator auto-scrolling can change the scroll position, so this is a layout comparison, not a frame-by-frame animation measurement. [Viewport record](viewports.json).

**Reduced motion: code inspected, OS-level behavior untested.** The supported browser session did not expose reduced-motion emulation; its actual preference was false. The new receipt reveal/mark and dialog transitions are disabled by the existing reduce media query. Normal-motion behavior was exercised.

## Exact-run evidence

| Check | Observed | Evidence |
|---|---|---|
| Rule | 500 GEL total; 100 GEL/order, electronics; actual confirmation by button | Browser rule screenshot and rule method summary; not a passkey claim |
| Model | Actual `claude-opus-5-5`, 6 HTTP 200 responses: one rule draft + five shopping responses | [trace.jsonl](trace.jsonl) |
| Merchant transport | **MCP**, SDK Streamable HTTP/JSON-RPC at `/mcp`, agent → bank → Qedi Tech `shop_a` | `services/agent/src/bank-client.ts`, `services/bank/src/shops.ts`, trace |
| Basket | One `xiaomi-type-c-earphones-white`, 3,900 + courier 1,000 = **4,900 tetri** | Signed-cart fields in [final-rehearsal.json](final-rehearsal.json) |
| Before delivery | **1 payment, 1 hold, 0 captures, held** | `phases[0]`, browser held screenshots |
| After one delivery click | **1 payment, 1 hold, 1 capture, captured** | `phases[1]`, browser paid screenshots |
| Receipt | Bank Ed25519 signature + exact payment/cart hash/amount/state match; browser WebCrypto also passed | Recorded verification, [read-only helper](verify-stage.mts), verified screenshots |
| Safe repeat | Same payment **and same capture receipt**, unchanged simulator counts, **451 GEL spending allowance** remaining | `phases[2]`, retry screenshots |
| Sealing | `seal: pending`, null root/tx, canonical `ok: false` | All phases; local signature success is kept separate |
| Local automated checks | **199/199** repository tests/typechecks; **11/11** offline/MCP/storefront smoke tests; frontend build PASS | [checks.json](checks.json) |
| GitHub CI | No check runs or commit statuses reported at verification; combined API state `pending` with an empty list | [github-status.json](github-status.json); not a CI pass claim |

Payment: `pay_224aec2e-f2ef-431e-b4cd-ce88faba6ca2`.
Cart: `cart_063aa2c7-2e23-4fa7-bdff-14bbd3d7abc5`.
Captured receipt: `rcpt_2ee3ac83-7910-4d20-8059-947420c94b6a`.

One concrete model/MCP correlation: model response record **27** emits `pay_for_cart`, tool_use `toolu_01LmM5ks4peJQy5XPanTmpmA`; bank MCP request record **28**, RPC id **5**, invokes `request_payment`; the trace records `TbcRail` with the payment ID and 4,900 tetri; the next model request **33** includes that tool_result ID. `create_cart` record 22 maps to merchant `create_checkout` record 26. The bank also searched grocery B/C, but purchased only from Qedi Tech.

Storefront: [Toka's pinned Qedi Tech upload](https://github.com/GYRAG/qedi/tree/1ced96b72ddd2ca8abee2db2fa73d23e5a452442), local `/` and `/mcp`, clean commit `1ced96b72ddd2ca8abee2db2fa73d23e5a452442`. No hosted deployment is claimed. The existing harness disables free pickup to require courier delivery; **that is operator configuration, not an AI delivery-slot decision**. UI merchant naming remains the owner's “მაღაზია A”. No image exists for this exact product, so none was invented.

Live: Claude, MCP calls, deterministic bank authorization, signature checks. Simulated: card saving, button approval, payment funds/provider, delivery. No real passkey, TBC sandbox, Rust receipt process or Solana transaction was exercised. The 451 GEL is a rule allowance, not a bank account balance. The weekly grocery result remains 93.20 GEL; no 96/free-delivery proposal was introduced.

## Windows reproduction (fresh folders; separate ports)

```powershell
$demo = Join-Path $env:TEMP ("qedi-polish-" + [guid]::NewGuid().ToString("N"))
git clone --branch codex/final-hackathon-integration https://github.com/GYRAG/qedi.git $demo
git -C $demo checkout --detach 69bccb33baaf1bbf64d149a9c3acca3c01d76ab2
git clone --branch toka/qedi-tech-shop --single-branch https://github.com/GYRAG/qedi.git "$demo-store"
git -C "$demo-store" checkout --detach 1ced96b72ddd2ca8abee2db2fa73d23e5a452442
npm ci --prefix "$demo-store"
Set-Location $demo
npm ci
npm run keys
npm run check
npm run build -w apps/web
$env:QEDI_TEST_STOREFRONT = "$demo-store"
npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts integration/smoke/storefront.test.mts
npm run demo -- --demo-confirmation --tech-shop "$demo-store" --env-file C:\Users\gagan\Desktop\qedi-live-smoke-codex\.env
```

The last path is the existing local key file used in this run; teammates substitute their own private env file. Its value is never printed or uploaded. The launcher reads it server-side, prints `urls.web`/`urls.shop_a`, allocates free ports and refuses an existing database. The final run used **http://localhost:64495** and storefront **http://127.0.0.1:64497**. Stage **http://localhost:64655** remained available (HTTP 200); no teammate service was stopped.

The independent [verification helper](verify-stage.mts) can be copied into the ignored `integration/smoke/output/` in a running fresh demo. Run `npx tsx integration/smoke/output/verify-stage.mts held`, then `captured`, then `retry` at the matching UI stages. It only reads records and writes its local evidence; it submits no payment.

### 60-second judging sequence (after setup)

1. Save the **simulated** demo card. Draft `ელექტრონიკაზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.` Review the two limits and the bank's summary. The initial passkey button exposes the explicit fallback; click **დადასტურება**. The final summary says **დადასტურდა ღილაკით** using Tamar's merged helper, while the demo banner labels it simulated—not passkey or bank confirmation. This supersedes the older exact-label sentence in STOREFRONT.md.
2. In Agent, send exactly `ერთი Xiaomi Type-C Earphones White მიყიდე, კურიერით მიწოდებიანად 100 ლარამდე.` The live model's response time is variable; do not promise it fits a fixed 60-second slot.
3. Point to **39 + 10 = 49 ₾**, open payment, and show **თანხა დაბლოკილია** (1 hold, 0 captures).
4. Operator clicks **მიწოდების სიმულაცია და ჩამოჭრა** once. Same payment becomes **გადახდილია**; receipt №4 appears (one capture).
5. Click **შემოწმება**. Show browser/bank signature and binding success, with the Solana seal still pending.
6. Return to the same chat tab and click **იმავე დავალების უსაფრთხოდ გამეორება**. Show the same reference/receipt and **451 ₾** remaining. Do not send identical text as a new task; that is a different operation.

No payment or MCP blocker was observed in this rehearsal. Remaining coverage limits are real authenticator/OS reduced motion, hosted storefront URL, external bank/sealing services, and persistence of the in-memory chat transcript across tab closure. Product fixes remain subject to the owners' review; #31 stays Draft.
