// MOCK: full local Checkout simulator; no real cards, bank calls or money.
import { PORTS } from "@qedi/shared/node";
import { startMockTbc } from "./simulator";

const mock = await startMockTbc({ port: PORTS.tbc_mock });
console.log(`TBC simulator listening at ${mock.url} (no real money)`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { void mock.close().then(() => process.exit(0)); });
}
