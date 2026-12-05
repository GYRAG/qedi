import { pathToFileURL } from "node:url";
import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectBank, type BankTools } from "./bank-client.js";
import { newState, realModel, runAgent, type AgentEvent, type CallModel } from "./agent.js";
import { AGENT_ID } from "./payment.js";
import { geminiModel } from "./gemini.js";
import { PORTS, loadKeys } from "./shared-shim.js";

/** Claude when ANTHROPIC_API_KEY is set (team standard); otherwise Gemini for local testing (DEV). */
function pickModel(): CallModel {
  if (!process.env.ANTHROPIC_API_KEY && process.env.GEMINI_API_KEY) {
    console.warn("[agent] DEV: using Gemini because ANTHROPIC_API_KEY is not set");
    return geminiModel(process.env.GEMINI_API_KEY);
  }
  return realModel();
}

export function buildApp(deps: { model?: CallModel; connect?: (secret: string) => Promise<BankTools> } = {}) {
  const app = Fastify({ logger: false });
  const connect = deps.connect ?? ((s: string) => connectBank(s));
  let model = deps.model;

  // One demo customer, one key, one conversation.
  let key: { key_id: string; secret: string } | undefined;
  let state = newState();
  let busy = false;

  app.get("/identity", async () => ({ agent_id: AGENT_ID, public_key: loadKeys(AGENT_ID).publicKeyB64u }));

  app.post<{ Body: { key_id: string; secret: string } }>("/key", async (req, reply) => {
    const { key_id, secret } = req.body ?? ({} as { key_id: string; secret: string });
    if (!key_id || !secret?.startsWith("agk_")) return reply.code(400).send({ error: { code: "BAD_KEY", message: "key_id and an agk_ secret are required" } });
    key = { key_id, secret };   // kept in memory only, never logged
    state = newState();
    return { ok: true };
  });

  app.post<{ Body: { message: string } }>("/chat", async (req, reply) => {
    const message = req.body?.message?.trim();
    if (!message) return reply.code(400).send({ error: { code: "EMPTY_MESSAGE", message: "message is required" } });
    if (!key) return reply.code(409).send({ error: { code: "NO_KEY", message: "The customer app hasn't handed the agent a key yet" } });
    if (busy) return reply.code(409).send({ error: { code: "BUSY", message: "The agent is still working on the last message" } });

    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const emit = (e: AgentEvent) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);

    busy = true;
    let bank: BankTools | undefined;
    try {
      model ??= pickModel();
      bank = await connect(key.secret);
      await runAgent({ message, bank, model, state, emit });
    } catch (e) {
      console.error(e);
      emit({ type: "error", text: "აგენტს შეცდომა მოუვიდა. სცადეთ თავიდან.", data: { message: e instanceof Error ? e.message : String(e) } });
    } finally {
      busy = false;
      await bank?.close().catch(() => {});
      reply.raw.end();
    }
  });

  app.post("/chat/reset", async () => { state = newState(); return { ok: true }; });

  // ---- DEV: demo viewer at http://localhost:4200/dev, plus a proxy to the shop's admin routes (same origin, no CORS) ----
  const viewer = join(dirname(fileURLToPath(import.meta.url)), "..", "dev", "viewer.html");
  app.get("/dev", async (_req, reply) => reply.type("text/html; charset=utf-8").send(readFileSync(viewer, "utf8")));
  const SHOP_ADMIN = `http://127.0.0.1:${PORTS.shop_a}/admin`;
  app.get("/dev/shop/state", async (_req, reply) => {
    try { return await (await fetch(`${SHOP_ADMIN}/state`)).json(); }
    catch { return reply.code(502).send({ error: { code: "SHOP_DOWN", message: "Shop is not running on :4101" } }); }
  });
  app.get<{ Params: { who: string }; Querystring: { since?: string } }>("/dev/log/:who", async (req, reply) => {
    const url = req.params.who === "bank" ? `http://127.0.0.1:${PORTS.bank}/log` : `${SHOP_ADMIN}/log`;
    try { return await (await fetch(`${url}?since=${Number(req.query.since ?? 0)}`)).json(); }
    catch { return reply.code(502).send({ entries: [], down: true }); }
  });
  app.post<{ Params: { path: string }; Body: unknown }>("/dev/shop/*", async (req, reply) => {
    const path = (req.params as Record<string, string>)["*"];
    try {
      const r = await fetch(`${SHOP_ADMIN}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req.body ?? {}) });
      return reply.code(r.status).send(await r.json());
    } catch { return reply.code(502).send({ error: { code: "SHOP_DOWN", message: "Shop is not running on :4101" } }); }
  });

  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildApp().listen({ port: PORTS.agent, host: "127.0.0.1" }).then(() => console.log(`demo agent on :${PORTS.agent}`));
}
