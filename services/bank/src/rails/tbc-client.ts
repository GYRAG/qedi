// TBC Checkout (E-Commerce) adapter. Uses only what TBC documents at
// https://developers.tbcbank.ge/llms.txt (reference pages read 2026-12-05):
//
//   POST /v1/tpay/access-token                 form: client_id, client_secret   header: apikey
//   POST /v1/tpay/payments/execution           recId, money{amount,currency}, preAuth, initiator,
//                                              merchantPaymentId, extra2        -> payId, status, ...
//   GET  /v1/tpay/payments/{payId}             -> status, amount, confirmedAmount, returnedAmount,
//                                              currency, preAuth, extra2, resultCode, recurringCard
//   POST /v1/tpay/payments/{payId}/completion  amount (may be less than the hold)
//   POST /v1/tpay/payments/{payId}/cancel      amount                            -> 200, no body
//
// What the docs do NOT give us, and this adapter therefore does not pretend to have:
//   - an idempotency key: a repeated execution is a second charge;
//   - a lookup by merchantPaymentId: details take TBC's payId only;
//   - merchantPaymentId in the details response. We bind a provider record to our payment
//     through `extra2` (52 ANS characters, echoed by details). If TBC does not echo it for
//     saved-card payments, matching is impossible and the payment stays unknown for review.
//
// The only documented host is production (https://api.tbcbank.ge). Checkout has no public
// sandbox, so this adapter refuses that host outright. It has run against the local
// simulator only; nothing here has been run against TBC.
import { ProviderDeclined, ProviderUncertain } from "./provider";
import type { HoldRequest, Provider, ProviderInfo, ProviderMode, ProviderPayment, ProviderStatus } from "./provider";

export const TBC_PRODUCTION_HOST = "api.tbcbank.ge";

// The card refusals TBC documents ("Card transaction business level result description",
// https://developers.tbcbank.ge/docs/result-code, read 2026-12-05). `approved` is not a refusal,
// and `check_with_acquirer` says the outcome has to be checked, so neither is listed.
export const TBC_DECLINE_CODES: ReadonlySet<string> = new Set([
  "decline_general", "decline_expired_card", "decline_suspected_fraud", "decline_restricted_card",
  "decline_invalid_card_number", "decline_not_sufficient_funds", "decline_card_not_effective",
]);

// TBC posts callbacks from these addresses (docs: "Callback URL").
export const TBC_CALLBACK_SOURCE_IPS: readonly string[] =
  ["193.104.20.44", "193.104.20.45", "185.52.80.44", "185.52.80.45"];

export interface TbcClientOptions {
  mode: ProviderMode;
  baseUrl: string;
  apiKey: string;
  clientId: string;
  clientSecret: string;
  timeoutMs?: number;
}

const STATUS: Record<string, ProviderStatus> = {
  Created: "created", Processing: "processing", Succeeded: "succeeded", Failed: "failed",
  Expired: "expired", WaitingConfirm: "held", CancelPaymentProcessing: "cancel_processing",
  PaymentCompletionProcessing: "completion_processing", Returned: "returned",
  PartialReturned: "partially_returned",
};

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Tetri to the decimal lari TBC expects ("format: 0.00"). The only place money is not an integer. */
export function toMajor(tetri: number): number {
  if (!Number.isSafeInteger(tetri) || tetri < 0) throw new Error("amount must be whole tetri");
  return Number((tetri / 100).toFixed(2));
}

/** Decimal lari from TBC back to tetri. Anything that is not a whole number of tetri is rejected. */
export function toTetri(major: unknown): number {
  if (typeof major !== "number" || !Number.isFinite(major) || major < 0) throw new ProviderUncertain("bad_amount");
  const tetri = Math.round(major * 100);
  if (Math.abs(major * 100 - tetri) > 1e-6) throw new ProviderUncertain("bad_amount");
  return tetri;
}

export function assertSafeBaseUrl(mode: ProviderMode, baseUrl: string): URL {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error("TBC base URL is not a valid URL"); }
  if (url.hostname.toLowerCase() === TBC_PRODUCTION_HOST)
    throw new Error("refusing to use TBC production (api.tbcbank.ge): sandbox, devnet and mocks only");
  if (mode === "mock" && !LOOPBACK.has(url.hostname))
    throw new Error("TBC_MODE=mock must point at the local simulator (127.0.0.1)");
  if (mode === "sandbox" && url.protocol !== "https:")
    throw new Error("TBC_MODE=sandbox needs an https base URL confirmed by the TBC mentor");
  return url;
}

export class TbcClient implements Provider {
  readonly info: ProviderInfo;
  protected readonly base: string;
  private readonly apiKey: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly timeoutMs: number;
  private token: { value: string; expiresAt: number } | undefined;

  constructor(options: TbcClientOptions) {
    this.base = assertSafeBaseUrl(options.mode, options.baseUrl).origin;
    this.info = {
      mode: options.mode,
      label: options.mode === "mock" ? "simulator" : "TBC",
      lookupByMerchantReference: false,
    };
    this.apiKey = options.apiKey;
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async hold(request: HoldRequest): Promise<ProviderPayment> {
    // extra2 carries our payment id so the details response can be matched to it.
    if (!/^[A-Za-z0-9_-]{1,52}$/.test(request.paymentId)) throw new ProviderDeclined("not_submitted:bad_payment_id");
    let token: string;
    try {
      token = await this.accessToken();
    } catch {
      // Nothing was submitted, so this is a definite failure, not an uncertain one.
      throw new ProviderDeclined("not_submitted:no_access_token");
    }
    const body = await this.send("POST", "/v1/tpay/payments/execution", token, {
      money: { amount: toMajor(request.amountTetri), currency: request.currency },
      recId: request.fundingRef,
      preAuth: true,
      initiator: "merchant",
      merchantPaymentId: request.paymentId,
      extra2: request.paymentId,
    });
    return parsePayment(body);
  }

  async capture(providerPaymentId: string, amountTetri: number): Promise<void> {
    const token = await this.tokenOrNotSubmitted();
    await this.send("POST", `/v1/tpay/payments/${encodeURIComponent(providerPaymentId)}/completion`, token,
      { amount: toMajor(amountTetri) });
  }

  async cancel(providerPaymentId: string, amountTetri: number): Promise<void> {
    const token = await this.tokenOrNotSubmitted();
    await this.send("POST", `/v1/tpay/payments/${encodeURIComponent(providerPaymentId)}/cancel`, token,
      { amount: toMajor(amountTetri) });
  }

  async details(providerPaymentId: string): Promise<ProviderPayment | undefined> {
    const token = await this.accessToken();
    const body = await this.send("GET", `/v1/tpay/payments/${encodeURIComponent(providerPaymentId)}`, token, undefined, true);
    return body === undefined ? undefined : parsePayment(body);
  }

  private async tokenOrNotSubmitted(): Promise<string> {
    try { return await this.accessToken(); } catch { throw new ProviderDeclined("not_submitted:no_access_token"); }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    const response = await this.fetch("/v1/tpay/access-token", {
      method: "POST",
      headers: { apikey: this.apiKey, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret }).toString(),
    });
    // Never include the response or the credentials in an error: they end up in logs.
    if (!response.ok) throw new ProviderUncertain(`access_token_http_${response.status}`);
    const json = await response.json().catch(() => undefined) as { access_token?: unknown; expires_in?: unknown } | undefined;
    if (!json || typeof json.access_token !== "string" || !json.access_token) throw new ProviderUncertain("access_token_malformed");
    const lifetime = typeof json.expires_in === "number" && json.expires_in > 120 ? json.expires_in : 300;
    this.token = { value: json.access_token, expiresAt: Date.now() + (lifetime - 60) * 1000 };
    return this.token.value;
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(this.base + path, { ...init, signal: AbortSignal.timeout(this.timeoutMs), redirect: "error" });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new ProviderUncertain(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network");
    }
  }

  /** One request, no retry. Maps TBC's answers to "definitely refused" or "uncertain". */
  protected async send(method: "GET" | "POST", path: string, token: string, json?: unknown, missingIsUndefined = false): Promise<unknown> {
    const response = await this.fetch(path, {
      method,
      headers: {
        apikey: this.apiKey, authorization: `Bearer ${token}`,
        ...(json === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    const text = await response.text().catch(() => { throw new ProviderUncertain("response_unreadable"); });
    let body: unknown;
    try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
    if (response.ok) return body;
    if (response.status === 404 && missingIsUndefined) return undefined;
    if (response.status === 401 || response.status === 403) {
      this.token = undefined;
      // Rejected at the gate. A read tells us nothing; a write was not processed.
      if (method === "GET") throw new ProviderUncertain(`http_${response.status}`);
      throw new ProviderDeclined(`not_submitted:http_${response.status}`);
    }
    if (response.status === 400 && method === "POST") {
      // TBC returns business refusals as 400 with a resultCode (docs: "Result Code"). A decline
      // frees the customer's budget, so only a documented decline code counts as one. A code
      // this adapter does not know proves nothing about whether money moved: it stays uncertain.
      const code = (body as { resultCode?: unknown } | undefined)?.resultCode;
      if (typeof code === "string") {
        if (TBC_DECLINE_CODES.has(code)) throw new ProviderDeclined(code);
        throw new ProviderUncertain("unrecognised_result_code");
      }
    }
    throw new ProviderUncertain(`http_${response.status}`);
  }
}

/** Parses the execution and details responses into the normalised provider record. */
export function parsePayment(body: unknown): ProviderPayment {
  if (!body || typeof body !== "object") throw new ProviderUncertain("response_malformed");
  const b = body as Record<string, unknown>;
  const status = typeof b.status === "string" ? STATUS[b.status] : undefined;
  if (typeof b.payId !== "string" || !b.payId || !status || typeof b.currency !== "string")
    throw new ProviderUncertain("response_malformed");
  const card = b.recurringCard as { cardMask?: unknown } | null | undefined;
  return {
    providerPaymentId: b.payId,
    status,
    currency: b.currency,
    amountTetri: toTetri(b.amount),
    confirmedTetri: b.confirmedAmount == null ? 0 : toTetri(b.confirmedAmount),
    returnedTetri: b.returnedAmount == null ? 0 : toTetri(b.returnedAmount),
    preAuth: b.preAuth === true || b.preAuth === "true" ? true : b.preAuth === false || b.preAuth === "false" ? false : undefined,
    // Only what the provider itself echoes counts. The execution response documents no
    // extra2, so the reference is taken from details and never assumed.
    merchantReference: typeof b.extra2 === "string" && b.extra2 ? b.extra2 : undefined,
    resultCode: typeof b.resultCode === "string" ? b.resultCode : undefined,
    cardMask: card && typeof card.cardMask === "string" ? card.cardMask : undefined,
  };
}
