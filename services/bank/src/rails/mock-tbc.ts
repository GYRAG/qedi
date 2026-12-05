// MOCK: the TBC Checkout simulator as its own process on 127.0.0.1:4300, started by `npm run dev`
// and `npm run dev:tbc -w services/bank`. Real: TBC Checkout (https://api.tbcbank.ge, production
// only). This process never contacts TBC, holds no real credentials and moves no money.
//
// Simulator-only switches (none of these exist at TBC):
//   POST /admin/next         { "outcome": "ok" | "decline" | "decline_400" | "unlisted_400" | "drop"
//                                         | "drop_request" | "timeout" | "error_500" | "duplicate_callback",
//                              "on"?: "execution" | "completion" | "cancel" | "details" }
//   GET  /admin/stats        request counters
//   GET  /admin/payments?merchantPaymentId=pay_…
//   POST /admin/advance-day
// The account simulator for "tbc_account" funding answers on the same port (not a TBC API):
//   POST /account-sim/v1/holds, GET /admin/account/stats, GET /admin/account/requests,
//   POST /admin/account/next   see account-simulator.ts
// Callbacks go to the bank's POST /tbc/callback; until the bank mounts that route, or when the
// bank is not running, they are dropped, as a lost callback would be.
// State is in memory: restarting the simulator forgets its payments.
import { PORTS } from "@qedi/shared";
import { MockTbc } from "./tbc-simulator";

const callbackUrl = `http://127.0.0.1:${PORTS.bank}/tbc/callback`;
const sim = new MockTbc({ callbackUrl, autoCallback: true });
const url = await sim.listen(PORTS.tbc_mock);
console.log(`[simulator] mock TBC Checkout listening on ${url} (not TBC; no real money). Callbacks -> ${callbackUrl}`);
console.log(`[simulator] account simulator on ${url}/account-sim (not a TBC API; no real account, no real money)`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { void sim.close().finally(() => process.exit(0)); });
}
