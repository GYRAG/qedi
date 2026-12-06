// The hosted demo's only public door. Vercel serves the web app and forwards /api and /agent here
// (vercel.json); this gateway forwards a request to the bank or the demo agent on 127.0.0.1 only
// if its route is listed below. It replaces Vite's local dev proxy and adds what a public site needs:
//
//   - only requests that came through Vercel (a shared secret header Vercel sets on every rewrite);
//   - a page's Origin must be one of the demo's sites; the bank then sees its usual local origin;
//   - every route needs the demo customer's session, except signing in and the console's reads, which the
//     bank itself leaves open;
//   - operator and simulator controls need the operator token, so a visitor can't use them;
//   - routes that call Claude have a per-visitor and a daily limit.
//
// MOCK: the whole hosted demo runs on the TBC simulator (TBC_MODE=mock). Real: TBC Checkout.
import { timingSafeEqual } from "node:crypto";

export type Access = "public" | "session" | "operator";
export interface Route { method: "GET" | "POST"; path: string; target: "bank" | "agent"; access: Access; model?: true }

// The bank's and the agent's routes, as the web app calls them. Anything else answers 404 here.
// `:id` is one path segment. /mcp, /shop-events, /tbc/callback and the services' /admin routes stay local.
export const ROUTES: Route[] = [
  // signing in and out
  { method: "GET", path: "/api/session", target: "bank", access: "public" },
  { method: "POST", path: "/api/session/demo", target: "bank", access: "public" },
  { method: "POST", path: "/api/session/signout", target: "bank", access: "public" },
  { method: "POST", path: "/api/webauthn/login/options", target: "bank", access: "public" },
  { method: "POST", path: "/api/webauthn/login/verify", target: "bank", access: "public" },
  { method: "GET", path: "/api/demo", target: "bank", access: "public" },
  { method: "GET", path: "/api/demo/stats", target: "bank", access: "public" },     // MOCK: the simulator's request counters
  // the console's reads, open in the bank too (one demo customer, simulated payments only)
  { method: "GET", path: "/api/payments", target: "bank", access: "public" },
  { method: "GET", path: "/api/shops", target: "bank", access: "public" },
  { method: "GET", path: "/api/disputes", target: "bank", access: "public" },
  { method: "GET", path: "/api/receipts/:id/verify", target: "bank", access: "public" },
  { method: "GET", path: "/api/events", target: "bank", access: "public" },
  // the customer app
  { method: "GET", path: "/api/cards", target: "bank", access: "session" },
  { method: "POST", path: "/api/cards/save", target: "bank", access: "session" },
  { method: "POST", path: "/api/cards/:id/remove", target: "bank", access: "session" },
  { method: "POST", path: "/api/rules/draft", target: "bank", access: "session", model: true },
  { method: "POST", path: "/api/rules", target: "bank", access: "session" },
  { method: "GET", path: "/api/rules", target: "bank", access: "session" },
  { method: "POST", path: "/api/keys/:id/revoke", target: "bank", access: "session" },
  { method: "POST", path: "/api/tasks", target: "bank", access: "session" },
  { method: "GET", path: "/api/approvals", target: "bank", access: "session" },
  { method: "POST", path: "/api/approvals/:id", target: "bank", access: "session" },
  { method: "POST", path: "/api/payments/:id/cancel", target: "bank", access: "session" },
  { method: "POST", path: "/api/disputes", target: "bank", access: "session", model: true },
  { method: "POST", path: "/api/webauthn/register/options", target: "bank", access: "session" },
  { method: "POST", path: "/api/webauthn/register/verify", target: "bank", access: "session" },
  { method: "POST", path: "/api/webauthn/sign/options", target: "bank", access: "session" },
  // MOCK: the simulator's labeled demo controls the customer app shows (simulated delivery, receipt check, and
  // the next payment's scenario). Like the one demo customer, the simulator is shared by every visitor.
  { method: "GET", path: "/api/demo/receipts/:id/verify", target: "bank", access: "session" },
  { method: "POST", path: "/api/demo/payments/:id/deliver", target: "bank", access: "session" },
  { method: "POST", path: "/api/demo/next", target: "bank", access: "session" },
  // analyst actions and the simulator's evidence lookup: never open to visitors
  { method: "POST", path: "/api/payments/:id/reconcile", target: "bank", access: "operator" },
  { method: "POST", path: "/api/shops/:id/unflag", target: "bank", access: "operator" },
  { method: "POST", path: "/api/disputes/:id/confirm", target: "bank", access: "operator" },
  { method: "GET", path: "/api/demo/payments/:id/evidence", target: "bank", access: "operator" },
  // the demo agent, under /agent like the Vite proxy (the prefix is removed before forwarding)
  { method: "GET", path: "/agent/identity", target: "agent", access: "session" },
  { method: "POST", path: "/agent/key", target: "agent", access: "session" },
  { method: "POST", path: "/agent/chat", target: "agent", access: "session", model: true },
  { method: "POST", path: "/agent/chat/reset", target: "agent", access: "session" },
];

const SEGMENT = /^[A-Za-z0-9_.~%-]{1,200}$/;

/**
 * The listed route a request target names, and the path to forward (query kept). Matching is exact
 * and case-sensitive, like Fastify's. Encoded characters are allowed only inside an `:id` segment and
 * must decode to one plain segment, so `/%61pi/...` or `/api/x%2F..%2F` never reaches a different route.
 */
export function matchRoute(method: string, target: string): { route: Route; forwardPath: string } | undefined {
  if (!target.startsWith("/") || target.startsWith("//")) return undefined;
  const q = target.indexOf("?");
  const path = q < 0 ? target : target.slice(0, q);
  const query = q < 0 ? "" : target.slice(q);
  const parts = path.split("/");
  for (const route of ROUTES) {
    if (route.method !== method) continue;
    const want = route.path.split("/");
    if (want.length !== parts.length) continue;
    const ok = want.every((w, i) => {
      if (w !== ":id") return w === parts[i];
      if (!SEGMENT.test(parts[i])) return false;
      let decoded: string;
      try { decoded = decodeURIComponent(parts[i]); } catch { return false; }
      return decoded !== "." && decoded !== ".." && !/[/\\?#\0]/.test(decoded);
    });
    if (ok) return { route, forwardPath: (route.target === "agent" ? path.slice("/agent".length) : path) + query };
  }
  return undefined;
}

/** Constant-time comparison of a presented secret with the configured one. An unset secret never matches. */
export function secretMatches(presented: string | string[] | undefined, expected: string | undefined): boolean {
  if (!expected || typeof presented !== "string") return false;
  const a = Buffer.from(presented), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The demo's own sites, from a comma-separated list such as
 * `https://qedi.vercel.app,https://*-team.vercel.app`. A `*` stands for one DNS label's leading part,
 * so `https://*-team.vercel.app` covers this project's Vercel preview addresses and nothing deeper.
 */
export function parseOrigins(list: string | undefined): (string | RegExp)[] {
  return (list ?? "").split(",").map(s => s.trim()).filter(Boolean).map(o => {
    if (!o.includes("*")) return o;
    if (!/^https:\/\/\*[a-z0-9.-]+$/.test(o)) throw new Error(`Unsupported origin pattern: ${o}`);
    return new RegExp("^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?" + o.slice("https://*".length).replaceAll(".", "\\.") + "$");
  });
}

/**
 * A page may call the bank only from one of the demo's sites. No Origin (a plain GET) is fine. The host's
 * own forwarding headers can't tell us the visitor's site: Railway's edge replaces x-forwarded-host.
 */
export function originAllowed(headers: Record<string, string | string[] | undefined>, allowed: (string | RegExp)[]): boolean {
  const origin = headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== "string") return false;
  return allowed.some(a => (typeof a === "string" ? a === origin : a.test(origin)));
}

/**
 * The visitor's IP, for the per-visitor limit. Vercel sends it as x-vercel-forwarded-for. On the way to the
 * backend x-forwarded-for starts with Vercel's own outgoing address instead, shared by many visitors.
 * Vercel doesn't always replace a value the visitor sent in that header, so the per-visitor limit only keeps
 * honest visitors from crowding each other out; the daily limit is what caps the spend.
 */
export function visitorOf(headers: Record<string, string | string[] | undefined>, socketAddress = "unknown"): string {
  const firstEntry = (h: string) => first(headers[h])?.split(",")[0]?.trim();
  return firstEntry("x-vercel-forwarded-for") || firstEntry("x-forwarded-for") || first(headers["x-real-ip"]) || socketAddress;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export interface ModelBudgetState { day: string; used: number }

/**
 * Limits on the routes that call Claude: per visitor per hour, and for everyone per UTC day. The daily
 * count is saved through `save`, so a restart doesn't reset it.
 */
export class ModelBudget {
  private recent = new Map<string, number[]>();
  constructor(
    private readonly limits: { perVisitorPerHour: number; perDay: number },
    private state: ModelBudgetState = { day: "", used: 0 },
    private readonly save: (s: ModelBudgetState) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  /** Takes one model call for this visitor, or says which limit stops it. */
  take(visitor: string): "ok" | "visitor_limit" | "daily_limit" {
    const t = this.now();
    const day = new Date(t).toISOString().slice(0, 10);
    if (this.state.day !== day) this.state = { day, used: 0 };
    if (this.state.used >= this.limits.perDay) return "daily_limit";
    const times = (this.recent.get(visitor) ?? []).filter(x => t - x < 3600_000);
    if (times.length >= this.limits.perVisitorPerHour) { this.recent.set(visitor, times); return "visitor_limit"; }
    times.push(t);
    this.recent.set(visitor, times);
    this.state = { day, used: this.state.used + 1 };
    this.save(this.state);
    return "ok";
  }

  get used(): ModelBudgetState { return { ...this.state }; }
}
