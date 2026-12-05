import { fileURLToPath } from 'node:url';
import { ChatJobs } from './jobs';
import { fixtureModel } from './fixture-model';
import { AGENT_ID, PORTS } from "@qedi/shared";
import { loadKeys } from "@qedi/shared/node";
import { buildAgentApp } from "./server";

const keys = loadKeys(AGENT_ID);
const app = buildAgentApp({ agent_id: AGENT_ID, publicKeyB64u: keys.publicKeyB64u, privateKey: keys.privateKey }, { model: process.env.AGENT_MODE === 'fixture' ? fixtureModel : undefined, jobs: new ChatJobs(fileURLToPath(new URL('../../../data/chat-jobs.json', import.meta.url))) });
await app.listen({ host: "127.0.0.1", port: PORTS.agent });
console.log(`agent on :${PORTS.agent}`);
