import { verifyBrowserReceipt } from '../receipt';
// Live client: talks to the bank layer (/api → :4000) and the demo agent (/agent → :4200)
// through Vite's dev proxy, so the browser sees a single origin.

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { isChatEvent } from "../chat";
import { passkeyAssertion, type PasskeyClient } from "../passkey";
import { readEvents } from "./sse";
import type { AuditEvent } from "@qedi/shared";
import { ApiError, NOT_AVAILABLE, unlessMissing, withDisputes, type DisputeView, type PaymentView, type QediApi } from "./types";

function errorOf(res: Response, data: unknown, label: string): ApiError {
  const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
  // A 404 without the bank's { error: { code } } body means the route itself isn't there yet
  // (Fastify's own 404). The screens say "not available yet" rather than show empty data.
  // TODO(bank): the card routes (/api/cards*) are the ones still missing.
  if (res.status === 404 && typeof err?.code !== "string") return new ApiError(NOT_AVAILABLE, label);
  return new ApiError(err?.code ?? `HTTP_${res.status}`, err?.message ?? res.statusText);
}

const jsonInit = (method: "GET" | "POST", body?: unknown, signal?: AbortSignal): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
  signal,
});

// The app shell listens, so a session that ended (expired, signed out elsewhere) shows the sign-in screen.
const signInListeners = new Set<() => void>();

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, jsonInit(method, body));
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = errorOf(res, data, `${method} ${path}`);
    if (err.code === "SIGN_IN_REQUIRED") signInListeners.forEach((listener) => listener());
    throw err;
  }
  return data as T;
}

const get = <T>(path: string) => call<T>("GET", path);
const post = <T>(path: string, body: unknown = {}) => call<T>("POST", path, body);

// The bank has no "is a passkey registered?" route, so the browser remembers that it registered one.
// When this flag and the bank disagree, passkeyAssertion (src/passkey.ts) sets it right.
const PASSKEY_FLAG = "qedi.passkey.registered";

export const passkeyRegistered = (): boolean => localStorage.getItem(PASSKEY_FLAG) === "1";
/** Since sign-in, the bank says how many passkeys the account has; the flag follows it. */
export const rememberPasskey = (on: boolean): void => (on ? localStorage.setItem(PASSKEY_FLAG, "1") : localStorage.removeItem(PASSKEY_FLAG));

const passkeyClient: PasskeyClient = {
  post,
  create: (options) => startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON }),
  get: (options) => startAuthentication({ optionsJSON: options as PublicKeyCredentialRequestOptionsJSON }),
  flag: { get: passkeyRegistered, set: rememberPasskey },
};

export const liveApi: QediApi = {
  mode: "live",

  session: () => get("/api/session"),
  signInDemo: () => post("/api/session/demo"),
  async signInWithPasskey() {
    const options = await post<PublicKeyCredentialRequestOptionsJSON>("/api/webauthn/login/options");
    return post("/api/webauthn/login/verify", await startAuthentication({ optionsJSON: options }));
  },
  signOut: () => post("/api/session/signout"),
  async addPasskey() {
    const options = await post<PublicKeyCredentialCreationOptionsJSON>("/api/webauthn/register/options");
    const added = await post<{ ok: boolean; credential_id: string }>("/api/webauthn/register/verify", await startRegistration({ optionsJSON: options }));
    rememberPasskey(true);
    return added;
  },
  onSignInRequired(listener) {
    signInListeners.add(listener);
    return () => signInListeners.delete(listener);
  },

  listCards: () => get("/api/cards"),
  saveCard: () => post("/api/cards/save"),
  removeCard: (recId) => post(`/api/cards/${encodeURIComponent(recId)}/remove`),

  draftRule: (text) => post("/api/rules/draft", { text }),
  agentIdentity: () => get("/agent/identity"),
  confirmWithPasskey: (purpose, hash) => passkeyAssertion(passkeyClient, purpose, hash),
  createRule: (body) => post("/api/rules", body),
  handKeyToAgent: (body) => post("/agent/key", body),
  listRules: () => get("/api/rules"),
  revokeKey: (keyId) => post(`/api/keys/${encodeURIComponent(keyId)}/revoke`),
  setTask: (body) => post("/api/tasks", body),

  async chat(message, onEvent, signal, requestId) {
    const res = await fetch("/agent/chat", jsonInit("POST", { message, request_id: requestId }, signal));
    // Errors before the stream starts (NO_KEY, BUSY, EMPTY_MESSAGE) come back as plain JSON.
    if (!res.ok || !res.body) throw errorOf(res, await res.json().catch(() => null), "POST /agent/chat");
    await readEvents(res.body, (event) => {
      if (isChatEvent(event)) onEvent(event);
    });
  },
  resetChat: () => post("/agent/chat/reset"),

  listApprovals: () => get("/api/approvals"),
  answerApproval: (id, body) => post(`/api/approvals/${encodeURIComponent(id)}`, body),

  async listPayments() {
    const [payments, disputes] = await Promise.all([
      get<PaymentView[]>("/api/payments"),
      unlessMissing(get<DisputeView[]>("/api/disputes")),
    ]);
    return withDisputes(payments, disputes ?? []);
  },
  cancelHold: (paymentId) => post(`/api/payments/${encodeURIComponent(paymentId)}/cancel`),
  fileDispute: (body) => post("/api/disputes", body),
  async verifyReceipt(receiptId) {
    const id = encodeURIComponent(receiptId);
    // The normal bank route verifies the seal. Demo signature evidence is separate:
    // a valid signature does not make an unsealed receipt finalized.
    const seal = await get<import('./types').SealCheck>(`/api/receipts/${id}/verify`);
    try {
      const proof = await get<import('./types').SealCheck>(`/api/demo/receipts/${id}/verify`);
      return {...proof, ...seal, browser_valid: await verifyBrowserReceipt(proof, await liveApi.listPayments())};
    } catch (error) {
      if (error instanceof ApiError && error.code === NOT_AVAILABLE) return seal;
      throw error;
    }
  },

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
  listShops: () => get("/api/shops"),
  listDisputes: () => get("/api/disputes"),
  confirmDispute: (id, confirm) => post(`/api/disputes/${encodeURIComponent(id)}/confirm`, { confirm }),
};
