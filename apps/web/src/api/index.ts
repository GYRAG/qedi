import { createPasskeyGate } from "../passkey";
import { liveApi, passkeyRegistered } from "./live";
import { createMockApi } from "./mock";
import type { QediApi } from "./types";

// Normal startup uses the bank and agent. Opt into VITE_QEDI_API=mock only for isolated UI previews.
export const api: QediApi = import.meta.env.VITE_QEDI_API === "mock" ? createMockApi() : liveApi;

/** Passkey confirmations, falling back to a confirm button while the bank has no WebAuthn routes. */
export const passkeys = createPasskeyGate(api, () => api.mode === "live" && passkeyRegistered());

/** Passkey confirmations, falling back to a confirm button while the bank has no WebAuthn routes. */
export const passkeys = createPasskeyGate(api, () => api.mode === "live" && passkeyRegistered());

export * from "./types";
