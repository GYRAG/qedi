// MOCK: the TBC Checkout simulator as its own process on 127.0.0.1:4300, started by `npm run dev`
// and `npm run dev:tbc -w services/bank`. Real: TBC Checkout (https://api.tbcbank.ge, production
// only). This process never contacts TBC, holds no real credentials and moves no money.
//
// Simulator-only switches (none of these exist at TBC):
//   POST /admin/next         { "outcome": "ok" | "decline" | "decline_400" | "unlisted_400" | "drop"
//                                         | "drop_no_callback" | "drop_request" | "timeout" | "error_500" | "duplicate_callback",
//                              "on"?: "execution" | "completion" | "cancel" | "details" }
//   drop_no_callback is execution-only: one hold, lost answer and lost automatic callback.
//   GET  /admin/stats        request counters
//   GET  /admin/payments?merchantPaymentId=pay_…
//   POST /admin/advance-day
// Callbacks go to the bank's POST /tbc/callback; until the bank mounts that route, or when the
// bank is not running, they are dropped, as a lost callback would be.
// State is in memory: restarting the simulator forgets its payments.
import { PORTS } from "@qedi/shared";
import { MockTbc } from "./tbc-simulator";

const callbackUrl = `http://127.0.0.1:${PORTS.bank}/tbc/callback`;
const sim = new MockTbc({ callbackUrl, autoCallback: true });
const url = await sim.listen(PORTS.tbc_mock);
console.log(`[simulator] mock TBC Checkout listening on ${url} (not TBC; no real money). Callbacks -> ${callbackUrl}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { void sim.close().finally(() => process.exit(0)); });
}
