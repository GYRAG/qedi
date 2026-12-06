// The public gateway's decisions, without starting any service: which routes exist, who may use them,
// which pages may call them, and the limits on routes that call Claude.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelBudget, ROUTES, matchRoute, originAllowed, parseOrigins, secretMatches, visitorOf } from "./gateway.ts";

test("only listed routes pass, with the agent's prefix removed and the query kept", () => {
  assert.deepEqual(matchRoute("GET", "/api/rules?x=1"), { route: ROUTES.find(r => r.path === "/api/rules" && r.method === "GET"), forwardPath: "/api/rules?x=1" });
  assert.equal(matchRoute("POST", "/agent/chat")?.forwardPath, "/chat");
  assert.equal(matchRoute("POST", "/agent/chat/reset")?.forwardPath, "/chat/reset");
  assert.equal(matchRoute("POST", "/api/payments/pay_1/cancel")?.route.access, "session");
  assert.equal(matchRoute("POST", "/api/demo/next")?.route.access, "session");
  for (const [method, target] of [
    ["POST", "/mcp"], ["GET", "/mcp"], ["POST", "/shop-events"], ["POST", "/tbc/callback"], ["GET", "/health"],
    ["POST", "/admin/next"], ["GET", "/agent/health"], ["DELETE", "/api/rules"], ["GET", "/api/rules/draft"],
    ["GET", "/api/added-later"], ["GET", "/API/rules"], ["GET", "/api/rules/"], ["GET", "//api/rules"],
    ["GET", "http://evil.example/api/rules"], ["GET", "/%61pi/rules"], ["POST", "/agent/../mcp"],
  ]) assert.equal(matchRoute(method, target), undefined, `${method} ${target}`);
});

test("an encoded id must stay one plain segment", () => {
  assert.ok(matchRoute("POST", "/api/cards/%E2%80%A61234/remove"));
  assert.ok(matchRoute("POST", "/api/cards/demo-card/remove"));
  for (const id of ["%2F..%2Fmcp", "..", ".", "%2e%2e", "a%3Fb", "a%23b", "%ZZ", "a%00b", "a%5Cb", ""])
    assert.equal(matchRoute("POST", `/api/payments/${id}/cancel`), undefined, id);
});

test("analyst actions are never open to a visitor's session, and only sign-in and the console's reads are open", () => {
  const operator = ROUTES.filter(r => r.access === "operator").map(r => `${r.method} ${r.path}`).sort();
  assert.deepEqual(operator, [
    "GET /api/demo/payments/:id/evidence", "POST /api/disputes/:id/confirm",
    "POST /api/payments/:id/reconcile", "POST /api/shops/:id/unflag",
  ]);
  const open = ROUTES.filter(r => r.access === "public").map(r => `${r.method} ${r.path}`).sort();
  assert.deepEqual(open, ["GET /api/demo", "GET /api/demo/stats", "GET /api/disputes", "GET /api/events", "GET /api/payments",
    "GET /api/receipts/:id/verify", "GET /api/session", "GET /api/shops", "POST /api/session/demo", "POST /api/session/signout",
    "POST /api/webauthn/login/options", "POST /api/webauthn/login/verify"]);
  assert.equal(new Set(ROUTES.map(r => `${r.method} ${r.path}`)).size, ROUTES.length, "each route listed once");
  assert.deepEqual(ROUTES.filter(r => r.model).map(r => `${r.method} ${r.path}`).sort(),
    ["POST /agent/chat", "POST /api/disputes", "POST /api/rules/draft"]);
});

test("secrets compare exactly, and an unset secret matches nothing", () => {
  assert.equal(secretMatches("s3cret", "s3cret"), true);
  assert.equal(secretMatches("s3cre", "s3cret"), false);
  assert.equal(secretMatches(undefined, "s3cret"), false);
  assert.equal(secretMatches(["s3cret"], "s3cret"), false);
  assert.equal(secretMatches("", undefined), false);
  assert.equal(secretMatches("anything", ""), false);
});

test("a page may call only from one of the demo's sites", () => {
  const sites = parseOrigins("https://qedi.vercel.app, https://*-team-projects.vercel.app,https://qedi.llc.ge");
  for (const origin of ["https://qedi.vercel.app", "https://qedi.llc.ge", "https://qedi-8wh5kr52j-team-projects.vercel.app",
    "https://qedi-git-aleksandre-hosted-demo-team-projects.vercel.app"])
    assert.equal(originAllowed({ origin }, sites), true, origin);
  assert.equal(originAllowed({}, sites), true, "no Origin: a plain GET");
  for (const origin of ["http://qedi.vercel.app", "https://evil.example", "https://qedi.vercel.app.evil.example", "null",
    "https://a.b-team-projects.vercel.app", "https://-team-projects.vercel.app", "https://qedi-x-team-projectsXvercel.app",
    "https://qedi.llc.ge:8443", "https://QEDI.vercel.app", "https://x-team-projects.vercel.app.evil.example"])
    assert.equal(originAllowed({ origin }, sites), false, origin);
  assert.equal(originAllowed({ origin: ["https://qedi.vercel.app"] as unknown as string }, sites), false);
  assert.equal(originAllowed({ origin: "https://qedi.vercel.app" }, []), false, "no sites listed: no page may post");
  assert.throws(() => parseOrigins("https://qedi.*.app"), /Unsupported/);
  assert.throws(() => parseOrigins("http://*-team.vercel.app"), /Unsupported/);
});

test("the visitor is the address Vercel saw, not Vercel's own outgoing address", () => {
  assert.equal(visitorOf({ "x-vercel-forwarded-for": "198.51.100.4", "x-forwarded-for": "76.76.21.1, 100.64.0.2", "x-real-ip": "76.76.21.1" }), "198.51.100.4");
  assert.equal(visitorOf({ "x-forwarded-for": "203.0.113.7, 76.76.21.1" }), "203.0.113.7");
  assert.equal(visitorOf({ "x-real-ip": "203.0.113.8" }), "203.0.113.8");
  assert.equal(visitorOf({}, "10.0.0.1"), "10.0.0.1");
});

test("routes that call Claude stop at the per-visitor and the daily limit, and the day's count is kept", () => {
  let now = Date.parse("2026-12-06T10:00:00Z");
  const saved: unknown[] = [];
  const b = new ModelBudget({ perVisitorPerHour: 2, perDay: 3 }, undefined, s => saved.push(s), () => now);
  assert.deepEqual([b.take("a"), b.take("a"), b.take("a")], ["ok", "ok", "visitor_limit"]);
  assert.equal(b.take("b"), "ok");
  assert.equal(b.take("c"), "daily_limit");
  assert.deepEqual(saved.at(-1), { day: "2026-12-06", used: 3 });
  // A restart reads the saved count: the day's limit still holds.
  const again = new ModelBudget({ perVisitorPerHour: 2, perDay: 3 }, { day: "2026-12-06", used: 3 }, () => {}, () => now);
  assert.equal(again.take("d"), "daily_limit");
  now = Date.parse("2026-12-07T00:00:01Z");
  assert.equal(again.take("d"), "ok", "a new UTC day starts again");
  now += 3600_000;
  assert.equal(b.take("a"), "ok", "an hour later the visitor may ask again");
});
