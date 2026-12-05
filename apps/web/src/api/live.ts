// Live client: talks to the bank layer (/api → :4000) and the demo agent (/agent → :4200)
// through Vite's dev proxy, so the browser sees a single origin.

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type { AuditEvent } from "@qedi/shared";
import { ApiError, NOT_AVAILABLE, type QediApi } from "./types";

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    // A 404 without the bank's { error: { code } } body means the route itself isn't there yet
    // (Fastify's own 404). The screens say "not available yet" rather than show empty data.
    // TODO(bank): cards, rule drafts, approvals, cancel, disputes, receipt checks and WebAuthn.
    if (res.status === 404 && typeof err?.code !== "string") throw new ApiError(NOT_AVAILABLE, `${method} ${path}`);
    throw new ApiError(err?.code ?? `HTTP_${res.status}`, err?.message ?? res.statusText);
  }
  return data as T;
}

const get = <T>(path: string) => call<T>("GET", path);
const post = <T>(path: string, body: unknown = {}) => call<T>("POST", path, body);

// The bank has no "is a passkey registered?" route yet, so the browser remembers that it
// registered one. Clearing site data means registering again.
const PASSKEY_FLAG = "qedi.passkey.registered";

async function ensurePasskey(): Promise<void> {
  if (localStorage.getItem(PASSKEY_FLAG) === "1") return;
  const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>("/api/webauthn/register/options");
  const response = await startRegistration({ optionsJSON });
  await post("/api/webauthn/register/verify", response);
  localStorage.setItem(PASSKEY_FLAG, "1");
}

export const liveApi: QediApi = {
  mode: "live",

  listCards: () => get("/api/cards"),
  saveCard: () => post("/api/cards/save"),
  removeCard: (recId) => post(`/api/cards/${encodeURIComponent(recId)}/remove`),

  draftRule: (text) => post("/api/rules/draft", { text }),
  agentIdentity: () => get("/agent/identity"),
  async confirmWithPasskey(purpose, hash) {
    await ensurePasskey();
    const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>("/api/webauthn/sign/options", { purpose, hash });
    return startAuthentication({ optionsJSON });
  },
  createRule: (body) => post("/api/rules", body),
  handKeyToAgent: (body) => post("/agent/key", body),
  listRules: () => get("/api/rules"),
  revokeKey: (keyId) => post(`/api/keys/${encodeURIComponent(keyId)}/revoke`),

  listApprovals: () => get("/api/approvals"),
  answerApproval: (id, body) => post(`/api/approvals/${encodeURIComponent(id)}`, body),

  listPayments: () => get("/api/payments"),
  cancelHold: (paymentId) => post(`/api/payments/${encodeURIComponent(paymentId)}/cancel`),
  fileDispute: (body) => post("/api/disputes", body),
  verifyReceipt: (receiptId) => get(`/api/receipts/${encodeURIComponent(receiptId)}/verify`),

  watchEvents(onEvent, onConnection) {
    // EventSource reconnects by itself; the bank then replays its recent events, so the console drops repeats by id.
    const source = new EventSource("/api/events");
    source.onopen = () => onConnection?.(true);
    source.onerror = () => onConnection?.(false);
    source.onmessage = (message) => {
      try {
        onEvent(JSON.parse(message.data as string) as AuditEvent);
      } catch {
        // not an event: skip it
      }
    };
    return () => source.close();
  },
  reconcile: (paymentId, body) => post(`/api/payments/${encodeURIComponent(paymentId)}/reconcile`, body),
  unflagShop: (shopId) => post(`/api/shops/${encodeURIComponent(shopId)}/unflag`),
};
