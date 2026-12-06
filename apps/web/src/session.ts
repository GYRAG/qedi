// The customer's sign-in state for the app shell (prototype: the bank's session routes are not in AGENTS.md §5 yet).
// The bank decides: GET /api/session says who is signed in, and any customer route answers 401 SIGN_IN_REQUIRED
// once the session is gone. The browser keeps no token of its own (the cookie is HttpOnly).

import { ApiError, NOT_AVAILABLE, type QediApi, type SessionView, type SignedIn } from "./api/types";
import type { PasskeyGate } from "./passkey";
import { t } from "./strings";

export type SessionState =
  | { status: "loading" }
  | { status: "signed-out"; notice?: string }
  | { status: "signed-in"; session: SignedIn };

export function createSessionStore(api: Pick<QediApi, "session" | "onSignInRequired">, gate: Pick<PasskeyGate, "sync">) {
  let state: SessionState = { status: "loading" };
  const listeners = new Set<() => void>();
  const set = (next: SessionState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const apply = (view: SessionView) => {
    if (!view.signed_in) return set({ status: "signed-out" });
    gate.sync(view.passkeys > 0);
    set({ status: "signed-in", session: view });
  };
  api.onSignInRequired(() => {
    if (state.status === "signed-in") set({ status: "signed-out", notice: t.account.expired });
  });
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    apply,
    async refresh() {
      try {
        apply(await api.session());
      } catch {
        set({ status: "signed-out", notice: t.account.unreachable });
      }
    },
  };
}

const hasCode = (err: unknown, code: string) => err instanceof ApiError && err.code === code;
const named = (err: unknown, name: string) => err instanceof Error && err.name === name;

/** The bank wants a sign-in in the last 5 minutes before it adds a passkey. */
export const needsReauth = (err: unknown) => hasCode(err, "REAUTH_REQUIRED");

/** The bank runs with the labelled demo button (`--demo-confirmation`), so its passkey routes are off. */
export const passkeysOff = (err: unknown) => hasCode(err, NOT_AVAILABLE);

/**
 * What to say when a passkey sign-in didn't work. Closing the prompt, a timeout and a device with no passkey
 * for this site all reach the page as NotAllowedError, so one message covers them, with a retry.
 */
export function signInProblem(err: unknown): string {
  if (passkeysOff(err)) return t.account.offSignIn;
  if (named(err, "NotAllowedError") || named(err, "AbortError")) return t.account.cancelled;
  if (hasCode(err, "PASSKEY_INVALID")) return t.account.invalid;
  if (named(err, "NotSupportedError") || named(err, "SecurityError")) return t.account.unsupported;
  return err instanceof Error ? t.error(err.message) : t.account.unreachable;
}

/** Whether "try again" can help after adding a passkey didn't work: not when this device already holds one. */
export const addRetryHelps = (err: unknown) => !named(err, "InvalidStateError");

/** What to say when adding a passkey didn't work (REAUTH_REQUIRED is handled before this). */
export function addPasskeyProblem(err: unknown): string {
  if (passkeysOff(err)) return t.account.offAdd;
  if (named(err, "InvalidStateError")) return t.account.addExists;
  if (named(err, "NotAllowedError") || named(err, "AbortError")) return t.account.addCancelled;
  if (hasCode(err, "PASSKEY_INVALID")) return t.account.invalid;
  return err instanceof Error ? t.error(err.message) : t.account.unreachable;
}
