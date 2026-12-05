// MOCK: a local, in-memory account-hold service for direct account payment (funding kind
// "tbc_account"). Its paths are our own shape, not a TBC API. Real: not connected. The closest
// documented TBC API (https://developers.tbcbank.ge/llms.txt, read 2026-12-06) is Open Banking
// Payments V2 "deferred payments": the customer authorises an amount once and the provider then
// starts payments within it. It needs a certificate and the customer's authorisation on TBC's
// side, and nothing here has been run against it. Checkout's unattended execution takes a saved
// card (recId) only. README.md has the detail.
//
// MockTbc (tbc-simulator.ts) serves it on the simulator's port next to the Checkout paths, with
// its own paths, counters and request log, so a test can tell which of the two a payment reached:
//   POST /account-sim/v1/holds                    accountId, amountTetri, currency, merchantPaymentId
//   GET  /account-sim/v1/holds/{holdId}
//   POST /account-sim/v1/holds/{holdId}/capture   amountTetri (may be less than the hold)
//   POST /account-sim/v1/holds/{holdId}/release   amountTetri (the whole hold, or a refund after capture)
//   GET  /admin/account/stats | /admin/account/requests | /admin/account/holds?merchantPaymentId=pay_…
//   POST /admin/account/next                      { "outcome": "ok" | "decline" | "drop" | "drop_request" | "timeout" | "error_500" }
// Amounts are integer tetri. There is no card number, card mask or recId anywhere in this service.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ProviderDeclined, ProviderUncertain } from "./provider";
import type { HoldRequest, Provider, ProviderInfo, ProviderPayment, ProviderStatus } from "./provider";
import { assertSafeBaseUrl } from "./tbc-client";

// MOCK: one fake customer account with a fixed balance. Real: the customer's account at the bank.
export const MOCK_TEST_ACCOUNT = { accountId: "mockacct0000000000000000000000000001", masked: "GE•• •••• •••• 0001", balanceTetri: 100_000 } as const;
// MOCK: a fixed, public key that only this simulator accepts. Real: the bank's internal service credentials.
export const MOCK_ACCOUNT_KEY = "mock-account-service-key";

export type AccountOutcome = "ok" | "decline" | "drop" | "drop_request" | "timeout" | "error_500";
const OUTCOMES: readonly AccountOutcome[] = ["ok", "decline", "drop", "drop_request", "timeout", "error_500"];

/** Refusals after which nothing is held. Any other error leaves the outcome open. */
export const ACCOUNT_DECLINE_CODES: ReadonlySet<string> =
  new Set(["INSUFFICIENT_FUNDS", "UNKNOWN_ACCOUNT", "INVALID_REQUEST", "UNKNOWN_HOLD", "NOT_ALLOWED"]);

const HOLD_ID = /^acct[0-9a-f]{16}$/;

interface AccountHold {
  holdId: string;
  status: "held" | "captured" | "released" | "partially_refunded" | "refunded";
  amountTetri: number;
  capturedTetri: number;
  returnedTetri: number;
  merchantPaymentId: string;
}

export interface MockAccountStats { hold: number; capture: number; release: number; details: number }

export class MockAccounts {
  readonly stats: MockAccountStats = { hold: 0, capture: 0, release: 0, details: 0 };
  /** Every request received: method, path and body, with the account id blanked. For checking the wire format. */
  readonly requests: { method: string; path: string; body: unknown }[] = [];
  private holds = new Map<string, AccountHold>();
  private queue: AccountOutcome[] = [];

  /** Queue the outcome of the next hold, capture or release. */
  next(outcome: AccountOutcome): void {
    this.queue.push(outcome);
  }

  /** Simulator-only: the hold made for one of our payment ids. */
  findByMerchantPaymentId(merchantPaymentId: string): Record<string, unknown> | undefined {
    for (const hold of this.holds.values()) if (hold.merchantPaymentId === merchantPaymentId) return wire(hold);
    return undefined;
  }

  /** What the test account can still cover: the balance less open holds and money already taken. */
  available(): number {
    let used = 0;
    for (const h of this.holds.values()) used += h.status === "held" ? h.amountTetri : h.capturedTetri - h.returnedTetri;
    return MOCK_TEST_ACCOUNT.balanceTetri - used;
  }

  /** True when the path belongs to this service. MockTbc routes those here. */
  static owns(path: string): boolean {
    return path.startsWith("/account-sim/") || path.startsWith("/admin/account/");
  }

  handle(method: string, url: URL, raw: string, req: IncomingMessage, res: ServerResponse): void {
    const path = url.pathname;
    if (path.startsWith("/admin/account/")) return this.admin(method, path, url, raw, res);
    if (req.headers.authorization !== `Bearer ${MOCK_ACCOUNT_KEY}`) return refuse(res, 401, "UNAUTHORIZED");
    let body: Record<string, unknown> = {};
    if (raw) {
      try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return refuse(res, 400, "INVALID_REQUEST"); }
    }
    this.requests.push({ method, path, body: "accountId" in body ? { ...body, accountId: "[accountId]" } : body });

    if (method === "POST" && path === "/account-sim/v1/holds") return this.hold(body, req, res);
    const match = /^\/account-sim\/v1\/holds\/([A-Za-z0-9_-]+)(\/capture|\/release)?$/.exec(path);
    if (!match) return refuse(res, 404, "NOT_FOUND");
    const hold = this.holds.get(match[1]!);
    if (method === "GET" && !match[2]) {
      this.stats.details++;
      return hold ? send(res, 200, wire(hold)) : refuse(res, 404, "UNKNOWN_HOLD");
    }
    if (method !== "POST" || !match[2]) return refuse(res, 404, "NOT_FOUND");
    return this.change(match[2] === "/capture" ? "capture" : "release", hold, body, req, res);
  }

  private hold(body: Record<string, unknown>, req: IncomingMessage, res: ServerResponse): void {
    const outcome = this.queue.shift() ?? "ok";
    if (outcome === "drop_request") return void req.socket.destroy();
    if (outcome === "error_500") return refuse(res, 500, "SIMULATED_FAILURE");
    this.stats.hold++;
    const amount = body.amountTetri;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0 || body.currency !== "GEL"
      || typeof body.merchantPaymentId !== "string" || !body.merchantPaymentId) return refuse(res, 400, "INVALID_REQUEST");
    if (body.accountId !== MOCK_TEST_ACCOUNT.accountId) return refuse(res, 400, "UNKNOWN_ACCOUNT");
    if (outcome === "decline" || amount > this.available()) return refuse(res, 400, "INSUFFICIENT_FUNDS");
    const hold: AccountHold = {
      holdId: `acct${randomBytes(8).toString("hex")}`, status: "held", amountTetri: amount,
      capturedTetri: 0, returnedTetri: 0, merchantPaymentId: body.merchantPaymentId,
    };
    this.holds.set(hold.holdId, hold);
    if (outcome === "drop") return void req.socket.destroy();
    if (outcome === "timeout") return;                       // the caller's own timeout ends it
    send(res, 200, wire(hold));
  }

  private change(kind: "capture" | "release", hold: AccountHold | undefined, body: Record<string, unknown>,
    req: IncomingMessage, res: ServerResponse): void {
    const outcome = this.queue.shift() ?? "ok";
    if (outcome === "drop_request") return void req.socket.destroy();
    if (outcome === "error_500") return refuse(res, 500, "SIMULATED_FAILURE");
    this.stats[kind]++;
    if (!hold) return refuse(res, 400, "UNKNOWN_HOLD");
    const amount = body.amountTetri;
    if (outcome === "decline" || typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0)
      return refuse(res, 400, "INVALID_REQUEST");
    if (kind === "capture") {
      if (hold.status !== "held" || amount > hold.amountTetri) return refuse(res, 400, "NOT_ALLOWED");
      hold.status = "captured";
      hold.capturedTetri = amount;      // the rest of the hold is free again
    } else if (hold.status === "held") {
      if (amount !== hold.amountTetri) return refuse(res, 400, "NOT_ALLOWED");
      hold.status = "released";
      hold.returnedTetri = amount;
    } else if (hold.status === "captured" || hold.status === "partially_refunded") {
      if (amount > hold.capturedTetri - hold.returnedTetri) return refuse(res, 400, "NOT_ALLOWED");
      hold.returnedTetri += amount;
      hold.status = hold.returnedTetri === hold.capturedTetri ? "refunded" : "partially_refunded";
    } else {
      return refuse(res, 400, "NOT_ALLOWED");
    }
    if (outcome === "drop") return void req.socket.destroy();
    if (outcome === "timeout") return;
    send(res, 200, wire(hold));
  }

  /** Simulator-only control surface. */
  private admin(method: string, path: string, url: URL, raw: string, res: ServerResponse): void {
    if (method === "GET" && path === "/admin/account/stats") return send(res, 200, this.stats);
    if (method === "GET" && path === "/admin/account/requests") return send(res, 200, this.requests);
    if (method === "GET" && path === "/admin/account/holds") {
      const found = this.findByMerchantPaymentId(url.searchParams.get("merchantPaymentId") ?? "");
      return found ? send(res, 200, found) : refuse(res, 404, "UNKNOWN_HOLD");
    }
    if (method === "POST" && path === "/admin/account/next") {
      let body: { outcome?: unknown } = {};
      try { body = JSON.parse(raw || "{}") as typeof body; } catch { /* handled below */ }
      if (!OUTCOMES.includes(body.outcome as AccountOutcome)) return refuse(res, 400, "BAD_OUTCOME", OUTCOMES.join(" | "));
      this.next(body.outcome as AccountOutcome);
      return send(res, 200, { ok: true });
    }
    refuse(res, 404, "NOT_FOUND", path);
  }
}

const wire = (h: AccountHold): Record<string, unknown> => ({ ...h, currency: "GEL" });

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function refuse(res: ServerResponse, status: number, code: string, message = code): void {
  send(res, status, { error: { code, message } });
}

const STATUS: Record<AccountHold["status"], ProviderStatus> = {
  held: "held", captured: "succeeded", released: "returned", partially_refunded: "partially_returned", refunded: "returned",
};

/**
 * The Provider port on the account simulator. There is no adapter for a real service behind it:
 * none is documented, so outside TBC_MODE=mock the rail has no account provider at all.
 */
export class MockAccountClient implements Provider {
  readonly info: ProviderInfo = { mode: "mock", label: "simulator", lookupByMerchantReference: true };
  private readonly base: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, timeoutMs = 15_000) {
    this.base = assertSafeBaseUrl("mock", baseUrl).origin;
    this.timeoutMs = timeoutMs;
  }

  owns(providerPaymentId: string): boolean {
    return HOLD_ID.test(providerPaymentId);
  }

  async hold(request: HoldRequest): Promise<ProviderPayment> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(request.paymentId)) throw new ProviderDeclined("not_submitted:bad_payment_id");
    // The whole request: an account, an amount and our payment id. No card reference exists to send.
    return parseHold(await this.send("POST", "/account-sim/v1/holds", {
      accountId: request.fundingRef, amountTetri: request.amountTetri, currency: request.currency, merchantPaymentId: request.paymentId,
    }));
  }

  async capture(providerPaymentId: string, amountTetri: number): Promise<void> {
    await this.send("POST", `/account-sim/v1/holds/${encodeURIComponent(providerPaymentId)}/capture`, { amountTetri });
  }

  async cancel(providerPaymentId: string, amountTetri: number): Promise<void> {
    await this.send("POST", `/account-sim/v1/holds/${encodeURIComponent(providerPaymentId)}/release`, { amountTetri });
  }

  async details(providerPaymentId: string): Promise<ProviderPayment | undefined> {
    const body = await this.send("GET", `/account-sim/v1/holds/${encodeURIComponent(providerPaymentId)}`);
    return body === undefined ? undefined : parseHold(body);
  }

  async findByMerchantReference(paymentId: string): Promise<ProviderPayment | undefined> {
    const body = await this.send("GET", `/admin/account/holds?merchantPaymentId=${encodeURIComponent(paymentId)}`);
    return body === undefined ? undefined : parseHold(body);
  }

  /** One request, no retry. A known refusal is definite; everything else leaves the outcome open. */
  private async send(method: "GET" | "POST", path: string, json?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method, signal: AbortSignal.timeout(this.timeoutMs), redirect: "error",
        headers: { authorization: `Bearer ${MOCK_ACCOUNT_KEY}`, ...(json === undefined ? {} : { "content-type": "application/json" }) },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      // Nobody listening: the connection was never made, so nothing was submitted.
      if ((error as { cause?: { code?: unknown } }).cause?.code === "ECONNREFUSED" && method === "POST")
        throw new ProviderDeclined("not_submitted:connection_refused");
      throw new ProviderUncertain(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network");
    }
    const text = await response.text().catch(() => { throw new ProviderUncertain("response_unreadable"); });
    let body: unknown;
    try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
    if (response.ok) return body;
    if (response.status === 404 && method === "GET") return undefined;
    if (method === "POST") {
      if (response.status === 401 || response.status === 403) throw new ProviderDeclined(`not_submitted:http_${response.status}`);
      const code = (body as { error?: { code?: unknown } } | undefined)?.error?.code;
      if (response.status === 400 && typeof code === "string" && ACCOUNT_DECLINE_CODES.has(code)) throw new ProviderDeclined(code);
    }
    throw new ProviderUncertain(`http_${response.status}`);
  }
}

function parseHold(body: unknown): ProviderPayment {
  if (!body || typeof body !== "object") throw new ProviderUncertain("response_malformed");
  const b = body as Record<string, unknown>;
  const status = typeof b.status === "string" ? STATUS[b.status as AccountHold["status"]] : undefined;
  const tetri = (value: unknown): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new ProviderUncertain("bad_amount");
    return value;
  };
  if (typeof b.holdId !== "string" || !b.holdId || !status || typeof b.currency !== "string") throw new ProviderUncertain("response_malformed");
  return {
    providerPaymentId: b.holdId, status, currency: b.currency,
    amountTetri: tetri(b.amountTetri), confirmedTetri: tetri(b.capturedTetri), returnedTetri: tetri(b.returnedTetri),
    preAuth: true,              // an account hold is a hold by construction
    merchantReference: typeof b.merchantPaymentId === "string" && b.merchantPaymentId ? b.merchantPaymentId : undefined,
    resultCode: undefined, cardMask: undefined,
  };
}
