import { registerAccountRoutes } from "./accounts/routes";
import type { AccountRail } from "./accounts/rail";
import Fastify from "fastify";
import { createBank, type BankDeps } from "./bank";
import { registerMcp } from "./mcp";
import { BankError } from "./ports";

export function buildApp(deps: BankDeps, account?: { rail: AccountRail; identity: { agent_id: string; public_key: string } }) {
  const bank = createBank(deps);
  const app = Fastify();

  if (account) registerAccountRoutes(app, bank, deps, account.rail, account.identity);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof BankError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: { code: "BAD_REQUEST", message: (err as Error).message } });
    console.error(err);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });

  type Id = { Params: { id: string } };
  app.get("/health", async () => ({ ok: true, service: "bank" }));
  app.post("/api/rules", async req => bank.createRule(req.body));
  app.get("/api/rules", async () => bank.listRules());
  app.post<Id>("/api/keys/:id/revoke", async req => bank.revokeKey(req.params.id));
  app.get("/api/payments", async () => bank.listPayments());
  app.post<Id>("/api/payments/:id/reconcile", async req => bank.reconcile(req.params.id, req.body));
  app.post<Id>("/api/shops/:id/unflag", async req => bank.unflagShop(req.params.id));

  // Console feed: recent audit events, then live ones.
  app.get("/api/events", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    bank.recentEvents().forEach(send);
    const off = bank.onEvent(send);
    req.raw.on("close", off);
  });

  registerMcp(app, bank);
  return { app, bank };
}
