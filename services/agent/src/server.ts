import { ChatJobs } from './jobs';
import Fastify from "fastify";
import type { KeyObject } from "node:crypto";
import { connectBank, type BankTools } from "./bank-client";
import { newState, realModel, resetState, runAgent, type AgentEvent, type CallModel } from "./agent";

export interface AgentIdentity { agent_id: string; publicKeyB64u: string; privateKey: KeyObject }

/**
 * The agent's HTTP face. The customer app (through the /agent proxy on :5173) reads /identity to create the rule,
 * hands over the issued key with POST /key, then streams turns from POST /chat as server-sent events.
 */
export function buildAgentApp(identity: AgentIdentity, deps: { model?: CallModel; connect?: (secret: string) => Promise<BankTools>; jobs?: ChatJobs } = {}) {
  const app = Fastify({ logger: false });
  const connect = deps.connect ?? ((s: string) => connectBank(s));
  let model = deps.model;
  const jobs = deps.jobs ?? new ChatJobs();

  // One demo customer, one key, one conversation.
  let key: { key_id: string; secret: string } | undefined;
  let state = newState(identity.privateKey);
  let busy = false;

  app.get("/health", async () => ({ ok: true, service: "agent", has_key: Boolean(key) }));
  app.get("/identity", async () => ({ agent_id: identity.agent_id, public_key: identity.publicKeyB64u }));

  app.post<{ Body: { key_id?: string; secret?: string } }>("/key", async (req, reply) => {
    const { key_id, secret } = req.body ?? {};
    if (!key_id || !secret?.startsWith("agk_")) return reply.code(400).send({ error: { code: "BAD_KEY", message: "key_id and an agk_ secret are required" } });
    key = { key_id, secret };   // kept in memory only, never logged
    state = newState(identity.privateKey);
    return { ok: true };
  });

  app.post<{ Body: { message?: string; request_id?: string } }>("/chat", async (req, reply) => {
    const message = req.body?.message?.trim();
    if (!message) return reply.code(400).send({ error: { code: "EMPTY_MESSAGE", message: "message is required" } });
    if (!key) return reply.code(409).send({ error: { code: "NO_KEY", message: "The customer app hasn't handed the agent a key yet" } });
    if (busy) return reply.code(409).send({ error: { code: "BUSY", message: "The agent is still working on the last message" } });

    const id = req.body.request_id;
    if (id !== undefined && (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id))) return reply.code(400).send({error:{code:'INVALID_REQUEST_ID',message:'Invalid task id'}});
    const job = id ? jobs.begin(id, key.key_id, message) : undefined;
    if (job?.kind === 'conflict' || job?.kind === 'unresolved') return reply.code(409).send({error:{code:job.kind === 'conflict' ? 'TASK_CONFLICT' : 'TASK_UNRESOLVED',message:'Inspect the original task and payment; do not submit a new purchase'}});
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const events: AgentEvent[] = [];
    const emit = (e: AgentEvent) => { events.push(e); reply.raw.write(`data: ${JSON.stringify(e)}\n\n`); };
    if (job?.kind === 'replay') { job.events.forEach(emit); reply.raw.end(); return; }

    busy = true;
    let bank: BankTools | undefined;
    try {
      model ??= realModel();
      bank = await connect(key.secret);
      await runAgent({ message, bank, model, state, emit });
    } catch {
      // SDK/transport errors can contain headers. Never persist or return their raw text.
      emit({ type: "error", text: "აგენტთან კავშირი ვერ დასრულდა. შეამოწმეთ გადახდის სტატუსი; გამოიყენეთ იმავე დავალების გამეორება.", data: { code: "AGENT_UNAVAILABLE" } });
    } finally {
      if (id) jobs.finish(id, events);
      busy = false;
      await bank?.close().catch(() => {});
      reply.raw.end();
    }
  });

  // Forgets the conversation but keeps payments still unknown, so the agent can't pay again until the bank resolves them.
  app.post("/chat/reset", async (_req, reply) => {
    if (busy) return reply.code(409).send({ error: { code: "BUSY", message: "The agent is still working on the last message" } });
    state = resetState(state);
    return { ok: true };
  });
  return app;
}
