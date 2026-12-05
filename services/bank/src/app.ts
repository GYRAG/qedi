import { registerHackathon } from './hackathon';
import Fastify from "fastify";
import { createBank, type BankDeps } from "./bank";
import { registerMcp } from "./mcp";
import { BankError } from "./ports";
import { tbcCallback } from "./rails/callback";

export function buildApp(deps: BankDeps) {
  const bank = createBank(deps);
  const app = Fastify();

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof BankError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: { code: "BAD_REQUEST", message: (err as Error).message } });
    console.error(err);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });

  type Id = { Params: { id: string } };
  app.get("/health", async () => ({ ok: true, service: "bank" }));
  app.post("/api/rules/draft", async req => bank.draft(req.body));
  app.post("/api/rules", async req => bank.confirmRule(req.body));
  app.get("/api/rules", async () => bank.listRules());
  app.get("/api/approvals", async () => bank.listApprovals());
  app.post<Id>("/api/approvals/:id", async req => bank.answerApproval(req.params.id, req.body));
  app.post<Id>("/api/keys/:id/revoke", async req => bank.revokeKey(req.params.id));
  app.post("/api/tasks", async req => bank.setTask(req.body));
  app.get("/api/payments", async () => bank.listPayments());
  app.post<Id>("/api/payments/:id/cancel", async req => ({ state: (await bank.cancelHold(req.params.id)).state }));
  app.post<Id>("/api/payments/:id/reconcile", async req => bank.reconcileChecked(req.params.id, req.body));
  app.get("/api/shops", async () => bank.listShops());
  app.get<Id>("/api/receipts/:id/verify", async req => bank.verifyReceipt(req.params.id));
  app.post<Id>("/api/shops/:id/unflag", async req => bank.unflagShop(req.params.id));
  app.get("/api/disputes", async () => bank.listDisputes());
  app.post("/api/disputes", async req => bank.fileDispute(req.body));
  app.post<Id>("/api/disputes/:id/confirm", async req => bank.confirmDispute(req.params.id, req.body));

  app.post("/api/webauthn/register/options", async () => bank.webauthn.registerOptions());
  app.post("/api/webauthn/register/verify", async req => bank.webauthn.registerVerify(req.body));
  app.post("/api/webauthn/sign/options", async req => bank.webauthn.signOptions(req.body));

  app.post("/shop-events", async req => bank.shopEvent(req.body));

  // TBC's notification that a payment changed: only a hint, checked against TBC's record. Always 200.
  app.post("/tbc/callback", async req => tbcCallback({ rail: deps.rail, bank }, req.body));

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
  registerHackathon(app, bank, deps);
  return { app, bank };
}
