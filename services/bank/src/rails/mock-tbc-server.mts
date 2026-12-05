// MOCK: the TBC Checkout simulator as its own process on 127.0.0.1:4300 (AGENTS.md section 5),
// for `npm run dev` and for the bank service running with TBC_MODE=mock.
// Real: TBC Checkout. This process never contacts TBC and holds no real credentials.
//
//   node services/bank/src/rails/mock-tbc-server.mts
//
// Simulator-only switches (none of these exist at TBC):
//   POST /admin/next         { "outcome": "ok" | "decline" | "decline_400" | "drop" | "drop_request"
//                                         | "timeout" | "error_500" | "duplicate_callback",
//                              "on"?: "execution" | "completion" | "cancel" | "details" }
//   GET  /admin/stats        request counters
//   GET  /admin/payments?merchantPaymentId=pay_…
//   POST /admin/advance-day
// Callbacks go to the bank's POST /tbc/callback on port 4000 (AGENTS.md section 5); if the bank
// is not running they are dropped, as a lost callback would be.
// State is in memory: restarting the simulator forgets its payments.
import { MockTbc } from "./mock-tbc.mts";
import { MOCK_TBC_PORT } from "./provider-config.mts";

const callbackUrl = "http://127.0.0.1:4000/tbc/callback";
const sim = new MockTbc({ callbackUrl, autoCallback: true });
const url = await sim.listen(MOCK_TBC_PORT);
console.log(`[simulator] mock TBC Checkout listening on ${url} (not TBC; no real money). Callbacks -> ${callbackUrl}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { void sim.close().finally(() => process.exit(0)); });
}
