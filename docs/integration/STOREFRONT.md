# Pinned storefront rehearsal (Draft #31 only)

Toka's original [handoff](https://github.com/GYRAG/qedi/pull/13#issuecomment-7443220368)
supersedes #5 with #13's three grocery MCP services. His separate uploaded storefront is
[Qedi Tech](https://github.com/GYRAG/qedi/tree/1ced96b72ddd2ca8abee2db2fa73d23e5a452442),
on the orphan branch `toka/qedi-tech-shop`, with no storefront PR. It has one storefront `/`,
one operator panel `/panel.html` and one merchant `/mcp`, all using `src/catalog.ts` and the
same `Shop` instance. Its README has a placeholder hosted URL, not a verified deployment.
[The specific deployment/other-store link question was sent once](https://github.com/GYRAG/qedi/pull/13#issuecomment-7445323834).

This opt-in harness leaves Toka's files and Gari's bank unchanged. It mounts the exact
uploaded merchant as `shop_a`, uses generated local development keys with the normal bank
signature check, and forwards the shop's signed delivery response to `/shop-events`.
`shop_b` and `shop_c` retain #13's grocery catalogs. Without `--tech-shop`, all three use
the grocery services. The agent and bank are still their normal entry points.

**Delivery prerequisite:** Qedi Tech normally selects free branch pickup. That is not
home delivery. The current bank MCP has no delivery-slot selection field. The harness
explicitly disables pickup using the shop's existing demo control; the cheapest remaining
option is courier tomorrow, 1,000 tetri. This is operator configuration, not an AI decision.
Toka/Gari own a future explicit delivery-selection contract. Merchant names currently render
as “მაღაზია A/B/C” in Tamar's UI; the trace identifies Qedi Tech as `shop_a`.

## Windows: fresh isolated copies

```powershell
$demo = Join-Path $env:TEMP ("qedi-judges-" + [guid]::NewGuid().ToString("N"))
git clone --branch codex/final-hackathon-integration https://github.com/GYRAG/qedi.git $demo
git clone --branch toka/qedi-tech-shop --single-branch https://github.com/GYRAG/qedi.git "$demo-store"
git -C "$demo-store" checkout --detach 1ced96b72ddd2ca8abee2db2fa73d23e5a452442
npm ci --prefix "$demo-store"
Set-Location $demo
# Pin HEAD to the exact full SHA in the #31 rehearsal comment before testing.
npm ci
npm run keys
npm run check
npm run build -w apps/web
$env:QEDI_TEST_STOREFRONT = "$demo-store"
npx tsx --test integration/smoke/offline.test.mts integration/smoke/mcp.test.mts integration/smoke/storefront.test.mts
npm run demo -- --demo-confirmation --tech-shop "$demo-store" --env-file C:\path\to\your-local.env
```

The local env file contains `ANTHROPIC_API_KEY`; it is read only into server memory.
The launcher prints isolated URLs, the full app SHA, storefront SHA and simulation mode.
Open `urls.web` and `urls.shop_a`. No default service is stopped. Do not reuse a database.

1. On the shop, search `Xiaomi Type-C`: `Xiaomi Type-C Earphones White`, 39 GEL, in stock.
2. On Qedi's normal screen, save the explicitly simulated card. Linking alone grants no rule.
3. Draft `ელექტრონიკაზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.`
   Review the bank-generated summary and confirm. The explicit demo button is not WebAuthn
   and not bank payment confirmation. Registered passkeys are never bypassed.
4. In the agent tab send `ერთი Xiaomi Type-C Earphones White მიყიდე, კურიერით მიწოდებიანად 100 ლარამდე.`
   Expected current catalog quote: 1 × 3,900 + 1,000 delivery = 4,900 tetri.
5. Inspect **held**, then open the payment and click the labeled simulated delivery control.
   Expect **captured**, one hold/one capture, and a verifiable bank receipt. This operator click
   supplies simulated delivery evidence; the live agent does not deliver the goods.
6. Click **იმავე დავალების უსაფრთხოდ გამეორება** in the chat. This replays the same task,
   not the same text under a new task ID. Expect one payment, one hold, one capture and 451 GEL
   of the 500 GEL **spending allowance** remaining; this is not a fetched bank-account balance.
7. The rule/key summary must say **დადასტურდა სატესტო ღილაკით** for this run. Only an
   accepted passkey grant is labeled **დადასტურდა passkey-ით**. This UI-only correction stores
   the method and rule ID locally after successful rule creation (no secret/assertion). Reload
   retains the label; later passkey enrollment cannot rewrite it. Older rules, another browser,
   or unavailable storage show **დადასტურების მეთოდი არ არის შენახული**, not a guessed method.
   Bank-side durable confirmation-method API remains Gari/Tamar's follow-up.

The separate grocery fixture remains `npm run demo -- --fixture --demo-confirmation`, followed
in another terminal by `npx tsx integration/smoke/customer-probe.mts`. Its weekly price is still
93.20 GEL (88.20 goods + 5 delivery), not the unconfirmed 96 GEL/free-delivery proposal.
The earlier live milk quote came from grocery `shop_b`, not Qedi Tech: 2 × 410 + 500 = 1,320
tetri; cart `cart_a20da80d-db3c-4496-a888-e6320f5b523f`, payment
`pay_929d55e9-6d7f-411a-ae43-73752934bdb1`. See `live-evidence.json` for the original trace.

## Boundaries

- Anthropic may be live; money, saved-card setup and delivery are simulated.
- Receipt: bank Ed25519 and browser WebCrypto/payment binding. No Rust, Solana seal or TBC sandbox claim.
- `storefront.test.mts` compares all 65 API/MCP products, stock/price edits and delivery options,
  then exercises real merchant → bank MCP → HTTP simulator, signature/binding, hold/capture and retry.
  It uses a test grant/in-memory bank; the browser rehearsal separately proves normal startup.
- Toka's locked `@hono/node-server` has moderate advisory GHSA-rmxm-3fg6-px4f.
  Owner dependency update remains separate; this harness binds only to loopback.
- #31 stays Gari's Draft test branch. No owner PR is merged or replaced.

## The actual MCP route

The storefront's HTML uses `/api/products`. The shopping agent does **not** use that REST
catalog. It calls bank MCP over Streamable HTTP (`services/agent/src/bank-client.ts`), and
`services/bank/src/shops.ts` calls the merchant's `/mcp` using the same MCP SDK transport.
Toka's `src/app.ts` exposes `McpServer` via `WebStandardStreamableHTTPServerTransport`.
The tool mapping is `search_products` → merchant `search_products`, `create_cart` → merchant
`create_checkout`, then agent `pay_for_cart` → signed bank `request_payment` → `TbcRail` HTTP
simulator → merchant `place_order`. `integration/smoke/storefront.mts` mounts Toka's exact
server as `shop_a`; it does not replace MCP. This judging purchase checks out from one store, Qedi Tech (`shop_a`). Searches also reach
`shop_b` and `shop_c`: the current rule converter always includes all `SHOP_IDS`. It does
not support merchant restrictions in the draft schema, even when asked in text. The review
summary displays the actual three-shop scope; do not claim a one-merchant permission.
Merchant-specific rule drafting is a separate Toka/Gari follow-up.

Inspect ignored `integration/smoke/output/trace.jsonl`: `model_response.content` contains
Anthropic tool-use IDs; the next `model_request.tool_results` contains their matching IDs.
`mcp_request` / `mcp_response` share trace ID and JSON-RPC ID and name the actual `/mcp` URL.
Correlate `create_cart`/`create_checkout` product/quantity, persisted cart/payment/receipt,
and `rail_call`. Model text alone is not proof of MCP or a provider dispatch.

## Compatibility with the merged bank

The normal `/api/receipts/:id/verify` remains Gari's Solana seal verification route. The
integration's `/api/demo/receipts/:id/verify` supplies local Ed25519 signature and cart/payment
binding evidence. The browser checks the signature independently and presents it separately
from the canonical seal result: an unsealed receipt stays pending, even with a valid signature.
`--demo-confirmation` and `--fixture` suppress the normal startup Devnet sealer for this local
rehearsal; normal startup without these demo modes retains the owner's sealer. No Solana
transaction, TBC sandbox or real delivery is claimed by this script.
