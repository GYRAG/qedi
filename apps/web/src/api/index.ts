import { createPasskeyGate } from "../passkey";
import { createSessionStore } from "../session";
import { liveApi, passkeyRegistered, rememberPasskey } from "./live";
import { createMockApi } from "./mock";
import type { QediApi } from "./types";

// Normal startup uses the bank and agent. Opt into VITE_QEDI_API=mock only for isolated UI previews.
export const api: QediApi = import.meta.env.VITE_QEDI_API === "mock" ? createMockApi() : liveApi;


/** Passkey confirmations, falling back to a confirm button only if the bank has no WebAuthn routes. */
export const passkeys = createPasskeyGate(api, () => api.mode === "live" && passkeyRegistered(), rememberPasskey);

/** Who is signed in, as the bank says. The app shell shows the sign-in screen until someone is. */
export const session = createSessionStore(api, passkeys);

export * from "./types";
