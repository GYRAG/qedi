import { ChatJobs } from "./jobs";
import { join } from "node:path";
import { fixtureModel } from "./fixture-model";
import { AGENT_ID, PORTS } from "@qedi/shared";
import { loadKeys } from "@qedi/shared/node";
import { buildAgentApp } from "./server";

const keys = loadKeys(AGENT_ID);
const mode = process.env.AGENT_MODE ?? "fixture";
if (!["fixture", "live"].includes(mode)) throw new Error("AGENT_MODE must be fixture or live");
const app = buildAgentApp({ agent_id: AGENT_ID, publicKeyB64u: keys.publicKeyB64u, privateKey: keys.privateKey }, { ...(mode === "fixture" ? { model: fixtureModel } : {}), jobs: new ChatJobs(join(process.env.QEDI_DATA_DIR || "data", "agent-jobs.json")) });
await app.listen({ host: "127.0.0.1", port: PORTS.agent });
console.log(`agent on :${PORTS.agent}; model=${mode === "fixture" ? "labeled scripted fixture (no API)" : "Anthropic"}`);
