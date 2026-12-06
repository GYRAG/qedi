import { registerHackathon } from './hackathon';
import Fastify, { type FastifyRequest } from "fastify";
import { PORTS, URLS } from "@qedi/shared/node";
import { createBank, type BankDeps } from "./bank";
import { registerMcp } from "./mcp";
import { BankError } from "./ports";
import { tbcCallback } from "./rails/callback";
import { SESSION_TTL_MS } from "./sessions";

// Every /api route needs the customer's session except these, so a new route stays closed until it's listed here.
// ponytail: the console has no sign-in yet, so its routes and the lists it reads are open. Give it one before real use.
const OPEN_ROUTES = new Set([
  // signing in and out
  "GET /api/session", "POST /api/session/demo", "POST /api/session/signout",
  "POST /api/webauthn/login/options", "POST /api/webauthn/login/verify",
  // the console
  "GET /api/payments", "POST /api/payments/:id/reconcile", "GET /api/shops", "POST /api/shops/:id/unflag",
  "GET /api/disputes", "POST /api/disputes/:id/confirm", "GET /api/receipts/:id/verify", "GET /api/events",
  // MOCK: the simulator's demo controls (hackathon.ts). Real: there are none.
  "GET /api/demo", "GET /api/demo/receipts/:id/verify", "POST /api/demo/next", "GET /api/demo/stats",
  "GET /api/demo/payments/:id/evidence", "POST /api/demo/payments/:id/deliver",
]);

export function buildApp(deps: BankDeps) {
  const bank = createBank(deps);
  const app = Fastify();

  // The session token lives in an HttpOnly, SameSite=Strict cookie. Its name carries the web port, so two local
  // Qedi instances on different ports don't overwrite each other's cookie (cookies ignore ports).
  const COOKIE = `qedi_session_${PORTS.web}`;
  const tokenOf = (req: FastifyRequest) => {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0 && part.slice(0, eq).trim() === COOKIE) return part.slice(eq + 1).trim() || undefined;
    }
    return undefined;
  };
  const sessionOf = (req: FastifyRequest) => bank.account.find(tokenOf(req));
  const cookie = (token: string, maxAgeS: number) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}`;

  app.addHook("onRequest", async (req, reply) => {
    // Decide on the route Fastify matched, not the raw URL: `/%61pi/rules` and an absolute-form target
    // (`GET http://host/api/rules`) reach the same handlers as `/api/rules`.
    const route = req.routeOptions.url;   // undefined for an unknown path, which answers 404
    if (!route?.startsWith("/api/")) return;
    // A page on another origin can't post to the bank, other localhost ports included (they count as the same site).
    const origin = req.headers.origin;
    if (req.method === "POST" && origin && origin !== URLS.web)
      return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Requests come from the Qedi app only" } });
    if (!OPEN_ROUTES.has(`${req.method} ${route}`) && !sessionOf(req))
      return reply.code(401).send({ error: { code: "SIGN_IN_REQUIRED", message: "Sign in first" } });
  });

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

  app.post("/api/webauthn/register/options", async req => bank.webauthn.registerOptions(sessionOf(req)));
  app.post("/api/webauthn/register/verify", async req => bank.webauthn.registerVerify(sessionOf(req), req.body));
  app.post("/api/webauthn/sign/options", async req => bank.webauthn.signOptions(req.body));

  // Sign-in. A new sign-in ends this browser's previous session; sign-out ends it and clears the cookie.
  app.get("/api/session", async req => bank.account.status(sessionOf(req)));
  app.post("/api/session/demo", async (req, reply) => {
    bank.account.signOut(tokenOf(req));
    const { token, session } = bank.account.demoSignIn();
    reply.header("set-cookie", cookie(token, SESSION_TTL_MS / 1000));
    return bank.account.status(session);
  });
  app.post("/api/webauthn/login/options", async () => bank.account.passkeyOptions());
  app.post("/api/webauthn/login/verify", async (req, reply) => {
    const { token, session } = await bank.account.passkeySignIn(req.body);
    bank.account.signOut(tokenOf(req));
    reply.header("set-cookie", cookie(token, SESSION_TTL_MS / 1000));
    return bank.account.status(session);
  });
  app.post("/api/session/signout", async (req, reply) => {
    reply.header("set-cookie", cookie("", 0));
    return bank.account.signOut(tokenOf(req));
  });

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
