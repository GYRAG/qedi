// The hosted demo's backend in one process: the TBC simulator, the bank, the three shops and the demo
// agent, each on its usual 127.0.0.1 port exactly as `npm run dev` starts them, and in front of them the
// gateway (gateway.ts) on $PORT, the only port the host exposes. The web app is served by Vercel.
//
//   npx tsx deploy/server.mts          (deploy/README.md lists the settings)
//
// MOCK: payments run on the TBC simulator (TBC_MODE=mock); no TBC credentials are read or needed.
// Real: TBC Checkout with the bank's confirmed test merchant.
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PORTS, URLS } from "@qedi/shared/node";
import { ModelBudget, matchRoute, originAllowed, parseOrigins, secretMatches, visitorOf, type ModelBudgetState } from "./gateway.ts";

const repo = fileURLToPath(new URL("../", import.meta.url));

// Payments: the simulator only. Refuse anything else rather than reach a bank.
if (process.env.TBC_MODE && process.env.TBC_MODE !== "mock") throw new Error("The hosted demo runs with TBC_MODE=mock only");
process.env.TBC_MODE = "mock";
// Passkeys are bound to http://localhost:5173 (AGENTS.md §5), so the public site confirms with the labeled demo button.
process.env.QEDI_DEMO_CONFIRMATION = "1";
// The live agent needs Claude. Without a key the demo starts on the labeled offline fixture, and /api/demo says so.
process.env.AGENT_MODE ??= process.env.ANTHROPIC_API_KEY ? "live" : "fixture";
if (process.env.AGENT_MODE === "live" && !process.env.ANTHROPIC_API_KEY) throw new Error("AGENT_MODE=live needs ANTHROPIC_API_KEY");

const PROXY_SECRET = process.env.QEDI_PROXY_SECRET || undefined;
const OPERATOR_TOKEN = process.env.QEDI_OPERATOR_TOKEN || undefined;
const ALLOW_DIRECT = process.env.QEDI_ALLOW_DIRECT === "1";   // local test only: no Vercel in front
if (!PROXY_SECRET && !ALLOW_DIRECT) throw new Error("Set QEDI_PROXY_SECRET (the same value as in the Vercel project)");
// The demo's own sites (deploy/README.md). A page from anywhere else can't post to the bank.
const PUBLIC_ORIGINS = parseOrigins(process.env.QEDI_PUBLIC_ORIGINS);
if (!PUBLIC_ORIGINS.length && !ALLOW_DIRECT) throw new Error("Set QEDI_PUBLIC_ORIGINS to the demo's sites");
const MAX_BODY = 256 * 1024;

// The database, chat jobs and the signing keys live on the host's persistent volume, so a restart or a new
// deploy keeps payments, receipts and the keys that signed them. The services read data/ and .keys/ in the
// repository, so those become links to the volume.
const persist = process.env.QEDI_PERSIST_DIR;
if (persist) {
  for (const [name, sub] of [["data", "data"], [".keys", "keys"]] as const) {
    const target = join(persist, sub);
    mkdirSync(target, { recursive: true });
    const link = join(repo, name);
    let present = true;
    try { lstatSync(link); } catch { present = false; }
    if (!present) symlinkSync(target, link, "junction");
    else if (realpathSync(link) !== realpathSync(target)) throw new Error(`${name}/ exists and isn't the persistent folder ${target}`);
  }
}
// Keys are made once, on the first start, and kept (the script skips keys that exist).
await import("../packages/shared/src/gen-keys.ts");

await import("../services/bank/src/rails/mock-tbc.ts");
await import("../services/bank/src/index.ts");
await import("../services/shops/src/index.ts");
await import("../services/agent/src/index.ts");

/** A whole-number setting, or its default when unset. A typo stops the start instead of lifting a limit. */
function wholeNumber(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number`);
  return n;
}

const budgetFile = join(repo, "data", "model-budget.json");
const budget = new ModelBudget(
  {
    perVisitorPerHour: wholeNumber("QEDI_MODEL_CALLS_PER_VISITOR_HOUR", 15),
    perDay: wholeNumber("QEDI_MODEL_CALLS_PER_DAY", 60),
  },
  existsSync(budgetFile) ? JSON.parse(readFileSync(budgetFile, "utf8")) as ModelBudgetState : undefined,
  s => writeFileSync(budgetFile, JSON.stringify(s)),
);

const commit = process.env.QEDI_COMMIT ?? process.env.RAILWAY_GIT_COMMIT_SHA ?? "unknown";
// What is actually running: a hash of the gateway's own source, since a host may restart an older upload
// under newer settings. Compare with: git show <commit>:deploy/gateway.ts and deploy/server.mts.
const source = createHash("sha256")
  .update(readFileSync(new URL("./gateway.ts", import.meta.url))).update(readFileSync(new URL("./server.mts", import.meta.url)))
  .digest("hex").slice(0, 12);
const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
};
const fail = (res: ServerResponse, status: number, code: string, message: string, headers?: Record<string, string>) =>
  send(res, status, { error: { code, message } }, headers);
const secondsToNextUtcDay = () => Math.ceil((new Date().setUTCHours(24, 0, 0, 0) - Date.now()) / 1000);

/** Whether this cookie is a signed-in customer session, asked of the bank itself. */
async function signedIn(cookie: string | undefined): Promise<boolean> {
  if (!cookie) return false;
  const r = await fetch(`http://127.0.0.1:${PORTS.bank}/api/session`, { headers: { cookie } });
  return r.ok && (await r.json() as { signed_in?: boolean }).signed_in === true;
}

// Headers a visitor must not pass on, and the forwarding headers that only this gateway reads.
const DROP = ["host", "connection", "keep-alive", "proxy-connection", "upgrade", "te", "trailer",
  "x-qedi-proxy-secret", "x-qedi-operator-token", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"];

function forward(req: IncomingMessage, res: ServerResponse, target: "bank" | "agent", path: string) {
  const port = target === "bank" ? PORTS.bank : PORTS.agent;
  const headers = { ...req.headers };
  for (const h of DROP) delete headers[h];
  // The visitor's page was checked against the public site above; the bank keeps checking its own origin.
  if (headers.origin) headers.origin = URLS.web;
  const up = request({ host: "127.0.0.1", port, method: req.method, path, headers }, upRes => {
    const out = { ...upRes.headers };
    delete out.connection; delete out["keep-alive"];
    out["cache-control"] ??= "no-store";
    out["x-accel-buffering"] = "no";        // stream the agent's steps as they come
    res.writeHead(upRes.statusCode ?? 502, out);
    upRes.pipe(res);
  });
  let tooLarge = false;
  up.on("error", () => {
    if (tooLarge) return;
    if (!res.headersSent) fail(res, 502, "UPSTREAM_UNAVAILABLE", "The demo service didn't answer; check the payment's status before trying again");
    else res.destroy();
  });
  // A visitor who leaves doesn't stop a payment: the agent finishes the task and keeps its result for a replay.
  res.on("close", () => { if (!res.writableFinished) up.destroy(); });
  // A GET carries no body (the handler refuses one), so nothing is read from the visitor after the reply starts.
  if (req.method === "GET") { req.resume(); up.end(); return; }
  let size = 0;
  req.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size <= MAX_BODY || tooLarge) return;
    tooLarge = true;
    req.unpipe(up); up.destroy();
    // The upstream may have answered already (a streamed reply); then the only way to stop is to close the connection.
    if (res.headersSent) { res.destroy(); req.destroy(); return; }
    fail(res, 413, "TOO_LARGE", "Request too large", { connection: "close" });
    res.once("finish", () => req.destroy());
  });
  req.pipe(up);
}

const server = createServer(async (req, res) => {
  try {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";
    if (method === "GET" && url === "/health") return send(res, 200, { ok: true, commit, source, agent_mode: process.env.AGENT_MODE, tbc_mode: process.env.TBC_MODE });
    if (!ALLOW_DIRECT && !secretMatches(req.headers["x-qedi-proxy-secret"], PROXY_SECRET))
      return fail(res, 403, "VIA_SITE_ONLY", "Open the Qedi demo site");
    const match = matchRoute(method, url);
    if (!match) return fail(res, 404, "NOT_FOUND", "Unknown route");
    if (!originAllowed(req.headers, PUBLIC_ORIGINS)) return fail(res, 403, "ORIGIN_NOT_ALLOWED", "Requests come from the Qedi app only");
    if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) return fail(res, 413, "TOO_LARGE", "Request too large");
    if (method === "GET" && (req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0))
      return fail(res, 400, "BAD_REQUEST", "A GET request has no body");
    const { route } = match;
    if (route.access === "operator" && !secretMatches(req.headers["x-qedi-operator-token"], OPERATOR_TOKEN))
      return fail(res, 403, "OPERATOR_ONLY", "An operator action: not open on the public demo");
    if (route.access === "session" && !(await signedIn(req.headers.cookie)))
      return fail(res, 401, "SIGN_IN_REQUIRED", "Sign in first");
    // The limits guard the Claude spend, so without a key (the offline fixture) there is nothing to count.
    if (route.model && process.env.ANTHROPIC_API_KEY) {
      const verdict = budget.take(visitorOf(req.headers, req.socket.remoteAddress));
      if (verdict === "daily_limit")
        return fail(res, 429, "DEMO_DAILY_LIMIT", "The live demo's daily limit is used up. Try again tomorrow (UTC)", { "retry-after": String(secondsToNextUtcDay()) });
      if (verdict === "visitor_limit")
        return fail(res, 429, "DEMO_VISITOR_LIMIT", "Too many requests from this visitor. Try again within the hour", { "retry-after": "3600" });
    }
    forward(req, res, route.target, match.forwardPath);
  } catch {
    if (!res.headersSent) fail(res, 500, "INTERNAL", "Internal error");
  }
});

const port = Number(process.env.PORT ?? 8080);
// Without Vercel in front (a local test) the gateway checks no secret, so it answers this machine only.
const host = ALLOW_DIRECT ? "127.0.0.1" : "0.0.0.0";
server.listen(port, host, () => {
  console.log(JSON.stringify({ gateway: `${host}:${port}`, commit, source, tbc_mode: process.env.TBC_MODE, agent_mode: process.env.AGENT_MODE,
    demo_confirmation: true, persistent: Boolean(persist), via_vercel_only: !ALLOW_DIRECT, operator_routes: OPERATOR_TOKEN ? "token" : "closed" }));
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { server.close(); process.exit(0); });
