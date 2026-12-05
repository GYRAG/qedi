# Exact-head judging rehearsal

Application tested from a clean clone: **5e24301481ff6e55286b61a7e7b627f377164a71** (Draft #31).
Unmodified external storefront: **1ced96b72ddd2ca8abee2db2fa73d23e5a452442**, `toka/qedi-tech-shop`.
This evidence-only branch does not advance or change the tested application head.

**Observed:** a live `claude-opus-5-5` browser request bought one Xiaomi Type-C Earphones White
from Qedi Tech (`shop_a`) for 3,900 + 1,000 courier = **4,900 tetri**. Six Anthropic HTTP 200
responses: one rule draft, five shopping turns. The agent searched all allowed merchants,
created the one matching cart, requested payment and checked status. The human confirmed the
spending grant first, then clicked simulated delivery after the hold. The merchant's ordinary
storefront checkout button was NOT used to pay; it would create a separate shop-only test order.

| Check | Observed | Evidence |
| --- | --- | --- |
| Same catalog | All 65 product IDs/names/prices/stock/categories match public API/MCP; stock/price edits and delivery options match | `compat-final.log`, `storefront-basket.jpg` |
| Live quote | cart_154e5651-3f3c-494d-9d57-91ecc50b9feb; one unit, 3,900 + 1,000 = 4,900 | `live-trace.jsonl`, receipt hash, storefront screenshot |
| Payment | pay_6dab2caf-9cb1-48bd-ba4f-f7cc192eb999; provider sim42a31186226293ff | `provider-record.json` |
| Hold before delivery | held, one hold, zero captures | `held-stats.json`, `desktop-held-receipt.jpg` |
| Capture and same-task retry | captured, one hold/one capture/zero cancels; unchanged after browser retry | `captured-stats.json`, `desktop-captured-receipt.jpg` |
| Receipt | Node Ed25519 independent verification and browser WebCrypto; payment/cart hash/amount/state match | `independent-verification.json`, `captured-verification.json`, mobile screenshot |
| Automated checks | 148 repository tests; 11 compatibility checks; frontend build pass | `check-final.log`, `compat-final.log`, `build-final.log` |
| Grocery fixture | 93.20 GEL purchase; cancel/retry/callback/lost-callback/reconcile/revoke pass | `fixture-result.json` |

Correlation: model `create_cart` tool_use `toolu_01XopNLSwiEFeBgLEcdJgRw8` → bank MCP RPC 4
→ merchant `create_checkout` on port 63060 RPC 1 (trace id 26). Model `pay_for_cart`
`toolu_01FXc6tW4wznY3N3wrn8MWkY` → bank `request_payment` RPC 5 (trace id 28) → TbcRail
same payment/4,900 tetri. Next model request id 33 contains the matching tool_result ID.
The bank then sends merchant `place_order` with the same cart and payment. The trace logs
MCP HTTP results and IDs, not complete payment-request/response bodies or credentials.

The earlier 13.20 GEL milk run was **grocery shop_b**, not this storefront: services/shops/src/catalog.ts,
2 × 410 + 500; its exact IDs are in the [startup recipe](../STOREFRONT.md). The old weekly
result remains **93.20 GEL**. No 96 GEL/free-home-delivery catalog was substituted.

## Design check and owner follow-ups

Compared running Qedi against the bundled `qedi-design-system.html`, Typography/Motion/Payment states,
and its shared CSS. Desktop measured 1280×720; narrow/mobile measured 321×707. Actual screens:
initial card/rules view, rule draft/review/demo confirmation, live chat, held/captured payment,
receipt verification, mobile history and rule budget. Screenshots here are from the tested SHA.

- Galio headings/amounts and Mersad body are mapped through Qedi Display/Qedi Sans, and both fonts
  appear in the frontend build. Confirmation and receipt amounts are stationary; payment labels
  distinguish held from paid. Mobile receipt scrolls without horizontal overflow (321px).
- Reduced motion: CSS rules plus CountingMoney/FoldedRing/ChatScreen matchMedia guards inspected;
  **OS-level reduced-motion execution not tested** in this browser. Do not claim otherwise.
- **Tamar:** `strings.ts:93` still says “დადასტურდა passkey-ით” after demo-button setup,
  contradicting the accurate demo banner and “passkey-ის გარეშე” badge. Display the actual method.
  The payment merchant heading uses Galio, while Gari's reference uses regular Mersad for merchant
  names. “მაღაზია A” also obscures the real Qedi Tech name. Owner files were not changed.
- **Toka/Gari:** current bank contract cannot select/describe a delivery slot. Harness explicitly
  disables free branch pickup through Toka's existing admin control; courier then costs 10 GEL.
  This is disclosed operator setup, not live AI delivery negotiation. Hosted URL/other storefront
  links are still requested in the original handoff thread. Local source is reproducible now.
- Toka's shop typecheck and seven tests pass. Its locked Hono server has moderate advisory
  GHSA-rmxm-3fg6-px4f; dependency maintenance belongs to Toka, separately from this loopback demo.

There is no execution blocker for this **local, simulated** 49 GEL purchase. Do not present it
as a deployed-store test, real card enrollment, real passkey/bank confirmation, TBC sandbox,
Rust receipt verification, or a Solana seal. `seal=pending`, no transaction/root published.
For a polished judging presentation, correct the misleading passkey copy with Tamar first.

## Reproduce

Use [STOREFRONT.md](../STOREFRONT.md), pin the application to the full tested SHA above and the
store to the full storefront SHA. It contains exact PowerShell setup and the Georgian inputs.
The separate fixture run used a second clean clone, fresh database and isolated ports.
All results here are local checks, not GitHub CI. #31 remains Draft and test-only.
