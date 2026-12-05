# Final judging rehearsal

Application commit: `5a16edb52eb896192549ee4151f7fcefa7e09717` (PR #31, Draft).
Integrated main: `32106936dfda376567fce9d07d48cb635f53262e`.
Unmodified Qedi Tech: `1ced96b72ddd2ca8abee2db2fa73d23e5a452442`.
Node v22.23.5; npm 10.9.9; fresh SQLite and generated development keys; separate loopback ports.

These are evidence artifacts only. The evidence commit is not the application commit.

- `final-rehearsal.json`: held, captured and same-task retry snapshots; 1 payment, 1 hold, 1 capture; 4,900 tetri; 45,100 remaining.
- `trace.jsonl` / `mcp-summary.json`: six real Claude Opus 5.5 HTTP-200 responses (one rule, five shopping), tool-use/result correlation, bank MCP and Qedi Tech MCP requests, one TbcRail dispatch. Replay added no model or rail call.
- `customer-fixture.json`: separate offline grocery smoke; 93.20 GEL capture, cancellation, lost response/callback, reference-required reconciliation, lower budget and revocation. Do not combine these counters with the live Tech run.
- Screenshots: actual held, captured/verified and remaining-budget screens on the application commit.
- Local `npm run check`: 183 tests, zero failures. Frontend build and 11 compatibility/MCP/storefront checks passed. Full offline customer probe passed. GitHub reported no check runs or status contexts at publication.

Local signature proof is verified by Node Ed25519, the bank and browser WebCrypto and bound to the saved payment/cart/amount/state. The canonical bank seal endpoint correctly remains `{ok:false,merkle_root:null,solana_tx:null,seal:"pending"}`. No Devnet or TBC sandbox was used. Card linking, confirmation button, merchant stock/delivery and funds are simulated; the model and MCP transport are real.

Reduced motion: code inspected; OS-level behavior untested. Browser preference was false. Windows Settings exposed no controllable window, and browser emulation was not available.

Reproduce with [the pinned Windows instructions](../../STOREFRONT.md). Approve the electronics rule (500 GEL total, 100 per order), then send exactly:

> ერთი Xiaomi Type-C Earphones White მიყიდე, კურიერით მიწოდებიანად 100 ლარამდე.

Expect held at 39 + 10 = 49 GEL. The operator clicks **მიწოდების სიმულაცია და ჩამოჭრა** once; only then does the UI say **გადახდილია**. Verify the receipt, replay **იმავე დავალების უსაფრთხოდ გამეორება**, then show 451 GEL remaining. This is the spending allowance, not a fetched bank balance.

The launcher explicitly disables free branch pickup to require courier delivery. The live agent does not choose that startup setting. It buys from Qedi Tech/shop_a; searches also reach the two grocery MCP services because the current rule draft permits all three shops. Merchant-specific draft restrictions and a hosted Tech URL remain owner follow-ups.
