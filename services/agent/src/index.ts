import { AGENT_ID, PORTS } from "@qedi/shared";
import { loadKeys } from "@qedi/shared/node";
import { buildAgentApp } from "./server";

const keys = loadKeys(AGENT_ID);
const app = buildAgentApp({ agent_id: AGENT_ID, publicKeyB64u: keys.publicKeyB64u, privateKey: keys.privateKey });
await app.listen({ host: "127.0.0.1", port: PORTS.agent });
console.log(`agent on :${PORTS.agent}`);
