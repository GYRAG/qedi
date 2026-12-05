// Passkey confirmations, with the confirm-button fallback from AGENTS.md's cut order.
//
// The bank doesn't serve /api/webauthn/* yet. When those routes come back NOT_AVAILABLE, the app
// says so once and from then on confirms with a plain button, sending the request without an
// assertion. Real passkeys replace this without screen changes: once the routes exist, the first
// confirmation goes through the passkey as before.

import { isNotAvailable, type PasskeyPurpose, type QediApi } from "./api/types";

/**
 * demo: the in-browser mock; unknown: not tried yet in this tab; ready: this browser has a passkey;
 * missing: the bank has no passkey routes yet, so confirmations use a plain button.
 */
export type PasskeyStatus = "demo" | "unknown" | "ready" | "missing";

export interface PasskeyGate {
  status(): PasskeyStatus;
  subscribe(listener: () => void): () => void;
  /**
   * Confirms a grant. Resolves to the assertion to send ({} without one, on the fallback), or to null
   * when this attempt just found the passkey routes missing: the screen now shows the plain button
   * and the customer presses it again. Nothing is sent to the bank in that case.
   */
  confirm(purpose: PasskeyPurpose, hash: string): Promise<{ assertion?: unknown } | null>;
}

export function createPasskeyGate(
  api: Pick<QediApi, "mode" | "confirmWithPasskey">,
  registered: () => boolean,
): PasskeyGate {
  let status: PasskeyStatus = api.mode === "mock" ? "demo" : registered() ? "ready" : "unknown";
  const listeners = new Set<() => void>();
  const set = (next: PasskeyStatus) => {
    status = next;
    listeners.forEach((listener) => listener());
  };

  return {
    status: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async confirm(purpose, hash) {
      // MOCK: confirm button instead of a passkey while the bank has no WebAuthn routes (the bank
      // doesn't verify assertions yet either, #11). Real: the passkey assertion for this grant.
      if (status === "missing") return {};
      try {
        const assertion = await api.confirmWithPasskey(purpose, hash);
        if (status === "unknown") set("ready");
        return { assertion };
      } catch (err) {
        if (!isNotAvailable(err)) throw err;
        set("missing");
        return null;
      }
    },
  };
}
