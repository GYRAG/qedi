// Chooses the payment provider from TBC_MODE. The default is the local simulator.
//   TBC_MODE=mock     (default) MockTbcClient -> simulator on 127.0.0.1:4300, label "simulator"
//   TBC_MODE=sandbox  TbcClient -> TBC_BASE_URL with TBC_API_KEY / TBC_CLIENT_ID / TBC_CLIENT_SECRET
// "sandbox" needs a non-production host confirmed by the TBC mentor. The documented host,
// api.tbcbank.ge, is production and is refused. There is no "live" mode in this codebase.
import { PORTS } from "@qedi/shared";
import { MockAccountClient } from "./account-simulator";
import { MockTbcClient } from "./tbc-simulator";
import { TbcClient } from "./tbc-client";
import type { Provider } from "./provider";

export const MOCK_TBC_URL = `http://127.0.0.1:${PORTS.tbc_mock}`;

type Env = Record<string, string | undefined>;

export function tbcMode(env: Env = process.env): "mock" | "sandbox" {
  const mode = (env.TBC_MODE ?? "mock").trim() || "mock";
  if (mode !== "mock" && mode !== "sandbox") throw new Error(`TBC_MODE must be "mock" or "sandbox", got "${mode}"`);
  return mode;
}

export function createProvider(env: Env = process.env): Provider {
  if (tbcMode(env) === "mock") return new MockTbcClient(MOCK_TBC_URL);
  const missing = ["TBC_BASE_URL", "TBC_API_KEY", "TBC_CLIENT_ID", "TBC_CLIENT_SECRET"].filter(name => !env[name]);
  if (missing.length) throw new Error(`TBC_MODE=sandbox needs ${missing.join(", ")}`);
  return new TbcClient({
    mode: "sandbox", baseUrl: env.TBC_BASE_URL!, apiKey: env.TBC_API_KEY!,
    clientId: env.TBC_CLIENT_ID!, clientSecret: env.TBC_CLIENT_SECRET!,
  });
}

/**
 * The provider for "tbc_account" funding (direct account payment).
 * MOCK: the account simulator, in mock mode only. Real: not connected. The closest documented TBC
 * API is Open Banking "deferred payments" (README.md), which needs a certificate and the
 * customer's authorisation on TBC's side. No adapter for it exists, so outside mock mode there is
 * no account provider and the rail declines such funding without sending anything.
 */
export function createAccountProvider(env: Env = process.env): Provider | undefined {
  return tbcMode(env) === "mock" ? new MockAccountClient(MOCK_TBC_URL) : undefined;
}
