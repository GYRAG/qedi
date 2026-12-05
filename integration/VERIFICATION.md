# Verification record

Working checkout: C:/Users/gagan/Desktop/qedi-integration-codex
Branch: codex/integration-demo

Executed successfully:
- Integration TypeScript check: tsc --noEmit -p integration/tsconfig.json
- Agent npm run check: TypeScript + 17/17 node:test cases
- Integration + receipt node:test: 2/2 + 5/5
- Payment engine node:test: 31/31
- run-demo.ps1 twice, separate fresh in-memory worlds and ephemeral keys each time

Both final runs:
- First quote: 10400 tetri, persisted OVER_PER_ORDER, simulator hold count 0
- Second quote: new cart ID/hash, 9600 tetri, hold count 1, capture count 1
- Receipt payment_id/cart_hash/amount_tetri/state equal committed source facts
- Bank signature and two-leaf local Merkle proof pass; another leaf fails proof
- 9600 -> 10400 tampering fails the original bank signature
- Confirmed refund plus same-operation replay: cancel count 1, refunded 9600 tetri
- Separate lost-response task: unknown, two status reads, hold count remains 1

See evidence/run-1.txt and evidence/run-2.txt for actual stdout.
No live Claude, TBC or Solana call. No push or PR.
