// MOCK: a local, in-memory simulator of TBC Checkout. Real: https://api.tbcbank.ge (production
// only; Checkout documents no sandbox host), reached through the same TbcClient.
//
// It serves the documented paths with the documented field names and statuses, so the one
// adapter is exercised over real HTTP. It moves no money and knows no real card.
// Everything under /admin is simulator-only and does not exist at TBC, in particular the
// lookup by merchantPaymentId: never treat a result from it as something TBC can supply.
//
// Our reading of TBC's rules, to confirm with the mentor on a test merchant:
//   - a pre-authorised payment is WaitingConfirm until completed or cancelled;
//   - a full cancel of a hold ends as Returned (the docs only forbid a partial one);
//   - after one partial cancel on the transaction day, further cancels that day are refused.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { TbcClient, parsePayment } from "./tbc-client";
import type { ProviderInfo, ProviderPayment } from "./provider";

// MOCK: fixed, public credentials that only this simulator accepts. Real: merchant
// client_id / client_secret from TBC's merchant dashboard and a developer-portal apikey.
export const MOCK_CREDENTIALS = { apiKey: "mock-apikey", clientId: "mock-client", clientSecret: "mock-secret" } as const;
// MOCK: one fake saved card. Real: the recId TBC returns when the customer saves a card on TBC's page.
export const MOCK_SAVED_CARD = { recId: "mockrec0000000000000000000000004242", cardMask: "510000******4242", expiryDate: "1230" } as const;

export type MockOutcome =
  | "ok"
  | "decline"             // the provider refuses: Failed on execution, 400 + resultCode elsewhere
  | "decline_400"         // execution refused as 400 + resultCode
  | "unlisted_400"        // a 400 whose resultCode TBC does not document: nothing can be concluded from it
  | "drop"                // the operation happens, the response is lost
  | "drop_no_callback"    // execution happens, but both its answer and automatic callback are lost
  | "drop_request"        // the request is lost before the provider sees it
  | "timeout"             // the operation happens, the response never comes
  | "error_500"           // the provider fails before doing anything
  | "duplicate_callback"; // the operation happens and its callback is sent twice

type Endpoint = "execution" | "completion" | "cancel" | "details";

// MOCK: stands for any result code missing from TBC's documented list. Real: whatever such code TBC sends.
const UNLISTED_RESULT_CODE = "limit_exceeded";

interface SimPayment {
  payId: string;
  status: "WaitingConfirm" | "Succeeded" | "Failed" | "Returned" | "PartialReturned";
  currency: string;
  amount: number;             // tetri inside the simulator; decimal lari on the wire
  confirmed: number;
  returned: number;
  preAuth: boolean;
  merchantPaymentId: string | null;
  extra2: string | null;
  resultCode: string;
  recId: string;
  day: number;
  partialCancelDay: number | null;
}

export interface MockTbcStats {
  token: number;
  execution: number;          // provider submissions of a new charge
  completion: number;
  cancel: number;
  details: number;
  callbacks: number;
}

export interface MockTbcOptions {
  /** Where to POST {"PaymentId"} callbacks. Leave unset to deliver only to in-process listeners. */
  callbackUrl?: string;
  /** Send a callback by itself when an execution reaches a final status. Default false. */
  autoCallback?: boolean;
  /** Whether details echo extra2. Turn off to see what happens if TBC does not. */
  echoExtra2?: boolean;
}

export class MockTbc {
  readonly stats: MockTbcStats = { token: 0, execution: 0, completion: 0, cancel: 0, details: 0, callbacks: 0 };
  /** Every request received, without credentials: method, path, body. For checking the wire format. */
  readonly requests: { method: string; path: string; body: unknown }[] = [];
  private payments = new Map<string, SimPayment>();
  private queue: { outcome: MockOutcome; on?: Endpoint; fromSelector: boolean }[] = [];
  private tokens = new Set<string>();
  private listeners = new Set<(providerPaymentId: string) => void>();
  private server: Server | undefined;
  private day = 0;
  private options: MockTbcOptions;

  constructor(options: MockTbcOptions = {}) {
    this.options = options;
  }

  /** Queue the outcome of the next matching call. `on` narrows it to one endpoint. */
  next(outcome: MockOutcome, on?: Endpoint, fromSelector = false): void {
    if (outcome === "drop_no_callback") {
      if (on && on !== "execution") throw new Error("drop_no_callback is execution-only");
      on = "execution";
    }
    // The customer demo sets one pending scenario. Scripted and endpoint-specific faults keep their order.
    if (fromSelector) this.queue = this.queue.filter(entry => !entry.fromSelector);
    this.queue.push({ outcome, on, fromSelector });
  }

  /** In-process stand-in for the bank's callback route. */
  onCallback(listener: (providerPaymentId: string) => void): void {
    this.listeners.add(listener);
  }

  /** Move the simulator's calendar: TBC allows another partial refund "in the following days". */
  advanceDay(): void {
    this.day++;
  }

  /** Deliver the callback for a payment (again). TBC's body is just {"PaymentId": "..."}. */
  async sendCallback(payId: string): Promise<void> {
    this.stats.callbacks++;
    for (const listener of this.listeners) listener(payId);
    if (this.options.callbackUrl) {
      await fetch(this.options.callbackUrl, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ PaymentId: payId }), signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    }
  }

  /** Simulator-only: the provider's record for one of our payment ids. */
  findByMerchantPaymentId(merchantPaymentId: string): Record<string, unknown> | undefined {
    for (const p of this.payments.values()) if (p.merchantPaymentId === merchantPaymentId) return this.wire(p);
    return undefined;
  }

  async listen(port = 0, host = "127.0.0.1"): Promise<string> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => resolve());
    });
    return `http://${host}:${(server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------- HTTP

  private take(endpoint: Endpoint): MockOutcome {
    const index = this.queue.findIndex(q => q.on ? q.on === endpoint : endpoint !== "details");
    return index < 0 ? "ok" : this.queue.splice(index, 1)[0]!.outcome;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://simulator");
    const path = url.pathname;
    const raw = await readBody(req);
    const method = req.method ?? "GET";

    if (path.startsWith("/admin/")) return this.admin(method, path, url, raw, res);
    // Simulator-only liveness check, kept from the stub this file replaces.
    if (method === "GET" && path === "/health") return send(res, 200, { ok: true, service: "mock-tbc" });

    if (method === "POST" && path === "/v1/tpay/access-token") {
      this.stats.token++;
      const form = new URLSearchParams(raw);
      this.requests.push({ method, path, body: { fields: [...form.keys()], contentType: req.headers["content-type"] } });
      if (req.headers.apikey !== MOCK_CREDENTIALS.apiKey || form.get("client_id") !== MOCK_CREDENTIALS.clientId
        || form.get("client_secret") !== MOCK_CREDENTIALS.clientSecret) return problem(res, 401, "Invalid credentials");
      const token = randomBytes(18).toString("base64url");
      this.tokens.add(token);
      return send(res, 200, { access_token: token, token_type: "Bearer", expires_in: 86400 });
    }

    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (req.headers.apikey !== MOCK_CREDENTIALS.apiKey || !bearer || !this.tokens.has(bearer))
      return problem(res, 401, "Invalid Api Key");

    let body: Record<string, unknown> = {};
    if (raw) {
      try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return problem(res, 400, "Malformed JSON", "decline_general"); }
    }
    this.requests.push({ method, path, body: redact(body) });

    if (method === "POST" && path === "/v1/tpay/payments/execution") return this.execution(body, req, res);
    const match = /^\/v1\/tpay\/payments\/([A-Za-z0-9_-]+)(\/completion|\/cancel)?$/.exec(path);
    if (!match) return problem(res, 404, "Not Found");
    const payment = this.payments.get(match[1]!);
    if (method === "GET" && !match[2]) {
      this.stats.details++;
      const outcome = this.take("details");
      if (outcome === "error_500") return problem(res, 500, "Simulated failure");
      if (outcome === "drop" || outcome === "drop_request") return void req.socket.destroy();
      return payment ? send(res, 200, this.wire(payment)) : problem(res, 404, "Payment not found");
    }
    if (method !== "POST" || !match[2]) return problem(res, 404, "Not Found");
    return this.change(match[2] === "/completion" ? "completion" : "cancel", payment, body, req, res);
  }

  private execution(body: Record<string, unknown>, req: IncomingMessage, res: ServerResponse): void {
    const outcome = this.take("execution");
    if (outcome === "drop_request") return void req.socket.destroy();
    if (outcome === "error_500") return problem(res, 500, "Simulated failure");
    this.stats.execution++;
    const money = body.money as { amount?: unknown; currency?: unknown } | undefined;
    const amount = wireTetri(money?.amount);
    if (!Number.isInteger(amount) || amount <= 0 || money?.currency !== "GEL" || body.recId !== MOCK_SAVED_CARD.recId)
      return problem(res, 400, "Bad Request", "decline_general");
    if (outcome === "decline_400") return problem(res, 400, "Declined", "decline_not_sufficient_funds");
    if (outcome === "unlisted_400") return problem(res, 400, "Declined", UNLISTED_RESULT_CODE);
    const declined = outcome === "decline";
    const preAuth = body.preAuth === true;
    const payment: SimPayment = {
      payId: `sim${randomBytes(8).toString("hex")}`,
      status: declined ? "Failed" : preAuth ? "WaitingConfirm" : "Succeeded",
      currency: "GEL", amount, confirmed: declined || preAuth ? 0 : amount, returned: 0, preAuth,
      merchantPaymentId: typeof body.merchantPaymentId === "string" ? body.merchantPaymentId : null,
      extra2: typeof body.extra2 === "string" ? body.extra2.slice(0, 52) : null,
      resultCode: declined ? "decline_not_sufficient_funds" : "approved",
      recId: MOCK_SAVED_CARD.recId, day: this.day, partialCancelDay: null,
    };
    this.payments.set(payment.payId, payment);
    if (outcome !== "drop_no_callback" && (this.options.autoCallback || outcome === "duplicate_callback")) {
      const times = outcome === "duplicate_callback" ? 2 : 1;
      setImmediate(() => { for (let i = 0; i < times; i++) void this.sendCallback(payment.payId); });
    }
    if (outcome === "drop" || outcome === "drop_no_callback") return void req.socket.destroy();
    if (outcome === "timeout") return;                       // the caller's own timeout ends it
    // The execution response documents no extra / extra2 echo, so none is sent.
    const { extra2: _extra2, resultCode: _resultCode, ...response } = this.wire(payment);
    send(res, 200, response);
  }

  private change(kind: "completion" | "cancel", payment: SimPayment | undefined, body: Record<string, unknown>,
    req: IncomingMessage, res: ServerResponse): void {
    const outcome = this.take(kind);
    if (outcome === "drop_request") return void req.socket.destroy();
    if (outcome === "error_500") return problem(res, 500, "Simulated failure");
    this.stats[kind]++;
    if (!payment) return problem(res, 400, "Unknown payment", "decline_general");
    if (outcome === "unlisted_400") return problem(res, 400, "Declined", UNLISTED_RESULT_CODE);
    const amount = wireTetri(body.amount);
    if (outcome === "decline" || outcome === "decline_400" || !Number.isInteger(amount) || amount <= 0)
      return problem(res, 400, "Declined", "decline_general");
    if (kind === "completion") {
      if (payment.status !== "WaitingConfirm" || amount > payment.amount) return problem(res, 400, "Declined", "decline_general");
      payment.status = "Succeeded";
      payment.confirmed = amount;       // TBC returns the rest of the hold to the customer by itself
    } else if (payment.status === "WaitingConfirm") {
      // "In case of pre-authorization, partial amount can not be canceled before payment completion."
      if (amount !== payment.amount) return problem(res, 400, "Declined", "decline_general");
      payment.status = "Returned";
      payment.returned = amount;
    } else if (payment.status === "Succeeded" || payment.status === "PartialReturned") {
      // "On the day of the transaction partial amount should be cancelled only one time."
      if (amount > payment.confirmed - payment.returned || payment.partialCancelDay === this.day)
        return problem(res, 400, "Declined", "decline_general");
      payment.returned += amount;
      payment.status = payment.returned === payment.confirmed ? "Returned" : "PartialReturned";
      if (payment.status === "PartialReturned") payment.partialCancelDay = this.day;
    } else {
      return problem(res, 400, "Declined", "decline_general");
    }
    if (outcome === "duplicate_callback") setImmediate(() => { void this.sendCallback(payment.payId); void this.sendCallback(payment.payId); });
    if (outcome === "drop") return void req.socket.destroy();
    if (outcome === "timeout") return;
    if (kind === "cancel") { res.writeHead(200); res.end(); return; }   // documented: 200, no body
    send(res, 200, {
      status: payment.status, amount: payment.amount / 100, confirmedAmount: payment.confirmed / 100,
      httpStatusCode: 200, developerMessage: null, userMessage: null,
    });
  }

  /** Simulator-only control surface. Nothing here exists at TBC. */
  private admin(method: string, path: string, url: URL, raw: string, res: ServerResponse): void {
    if (method === "POST" && path === "/admin/next") {
      let body: { outcome?: unknown; on?: unknown } = {};
      try { body = JSON.parse(raw || "{}") as typeof body; } catch { /* handled below */ }
      const outcomes: MockOutcome[] = ["ok", "decline", "decline_400", "unlisted_400", "drop", "drop_no_callback", "drop_request", "timeout", "error_500", "duplicate_callback"];
      const endpoints: Endpoint[] = ["execution", "completion", "cancel", "details"];
      if (!outcomes.includes(body.outcome as MockOutcome)) return send(res, 400, { error: { code: "BAD_OUTCOME", message: outcomes.join(" | ") } });
      if (body.outcome === "drop_no_callback" && body.on !== undefined && body.on !== "execution")
        return send(res, 400, { error: { code: "BAD_OUTCOME", message: "drop_no_callback is execution-only" } });
      const endpoint = endpoints.includes(body.on as Endpoint) ? body.on as Endpoint : undefined;
      this.next(body.outcome as MockOutcome, endpoint, body.on === undefined);
      return send(res, 200, { ok: true });
    }
    if (method === "GET" && path === "/admin/stats") return send(res, 200, this.stats);
    if (method === "GET" && path === "/admin/payments") {
      const found = this.findByMerchantPaymentId(url.searchParams.get("merchantPaymentId") ?? "");
      return found ? send(res, 200, found) : send(res, 404, { error: { code: "NOT_FOUND", message: "no such payment" } });
    }
    if (method === "POST" && path === "/admin/advance-day") { this.advanceDay(); return send(res, 200, { ok: true }); }
    send(res, 404, { error: { code: "NOT_FOUND", message: path } });
  }

  /** A payment as TBC's "get payment details" documents it: decimal lari, TBC field names. */
  private wire(p: SimPayment): Record<string, unknown> {
    return {
      payId: p.payId, status: p.status, currency: p.currency, amount: p.amount / 100,
      confirmedAmount: p.confirmed / 100, returnedAmount: p.returned / 100, links: null,
      transactionId: `sim-${p.payId}`, paymentMethod: 5, preAuth: p.preAuth,
      recurringCard: { recId: p.recId, cardMask: MOCK_SAVED_CARD.cardMask, expiryDate: MOCK_SAVED_CARD.expiryDate },
      extra: null, ...(this.options.echoExtra2 === false ? {} : { extra2: p.extra2 }),
      resultCode: p.resultCode, httpStatusCode: 200, developerMessage: null, userMessage: null,
    };
  }
}

/**
 * The adapter pointed at the simulator. The one extra method is the simulator's own lookup
 * by our payment id. TBC documents nothing like it, so the plain TbcClient does not have it.
 */
export class MockTbcClient extends TbcClient {
  override readonly info: ProviderInfo = { mode: "mock", label: "simulator", lookupByMerchantReference: true };

  constructor(baseUrl: string, timeoutMs?: number) {
    super({ mode: "mock", baseUrl, ...MOCK_CREDENTIALS, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  }

  async findByMerchantReference(paymentId: string): Promise<ProviderPayment | undefined> {
    const response = await fetch(`${this.base}/admin/payments?merchantPaymentId=${encodeURIComponent(paymentId)}`,
      { signal: AbortSignal.timeout(5000) });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`simulator lookup failed: ${response.status}`);
    return parsePayment(await response.json());
  }
}

/** Start a simulator on a free local port and return an adapter connected to it. */
export async function startMockTbc(options: MockTbcOptions & { port?: number; timeoutMs?: number } = {}) {
  const sim = new MockTbc(options);
  const url = await sim.listen(options.port ?? 0);
  return { sim, url, provider: new MockTbcClient(url, options.timeoutMs), close: () => sim.close() };
}

/**
 * Decimal lari from the wire to tetri. An amount with more than two decimals is not a whole
 * number of tetri: it is refused (NaN), never rounded into a different amount.
 */
function wireTetri(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1_000_000_000) return NaN;
  return Number(value.toFixed(2)) === value ? Math.round(value * 100) : NaN;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64 * 1024) { req.destroy(); reject(new Error("body too large")); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

// TBC's error shape (application/problem+json), with resultCode on business refusals.
function problem(res: ServerResponse, status: number, title: string, resultCode?: string): void {
  res.writeHead(status, { "content-type": "application/problem+json" });
  res.end(JSON.stringify({
    type: `https://developers.tbcbank.ge/docs/error-type-${status}`, title, status: String(status), detail: title,
    systemCode: `simulator.${status}`, ...(resultCode ? { resultCode } : {}),
  }));
}

/** The request log is for checking field names; keep the saved-card reference out of it. */
function redact(body: Record<string, unknown>): Record<string, unknown> {
  return "recId" in body ? { ...body, recId: "[recId]" } : body;
}
