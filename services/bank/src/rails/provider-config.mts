// Chooses the payment provider from TBC_MODE. The default is the local simulator.
//   TBC_MODE=mock     (default) MockTbcClient -> simulator on 127.0.0.1:4300, label "simulator"
//   TBC_MODE=sandbox  TbcClient -> TBC_BASE_URL with TBC_API_KEY / TBC_CLIENT_ID / TBC_CLIENT_SECRET
// "sandbox" needs a non-production host confirmed by the TBC mentor. The documented host,
// api.tbcbank.ge, is production and is refused. There is no "live" mode in this codebase.
import { MockTbcClient } from "./mock-tbc.mts";
import { TbcClient } from "./tbc-client.mts";
import type { Provider } from "./provider.mts";

// Port from AGENTS.md section 5. Move to packages/shared with the other port constants.
export const MOCK_TBC_PORT = 4300;
export const MOCK_TBC_URL = `http://127.0.0.1:${MOCK_TBC_PORT}`;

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
