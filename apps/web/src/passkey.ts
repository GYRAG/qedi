// Passkey confirmations (AGENTS.md §5), with the confirm-button fallback from AGENTS.md's cut order.
//
// The bank serves /api/webauthn/* (#30). Once the customer has a passkey, the bank requires it for
// rules and approvals; before that, it still takes a confirmation without one. The fallback below
// covers a bank without the passkey routes: the app says so once and then confirms with a plain button.

import { ApiError, isNotAvailable, type PasskeyPurpose, type QediApi } from "./api/types";
import { t } from "./strings";

/**
 * demo: the in-browser mock; unknown: not tried yet in this tab; ready: this browser has a passkey;
 * missing: the bank has no passkey routes, so confirmations use a plain button.
 */
export type PasskeyStatus = "demo" | "unknown" | "ready" | "missing";

/** How a grant was confirmed, for the label next to it. Never inferred from whether a passkey exists today. */
export type ConfirmMethod = "passkey" | "button" | "demo";

export interface Confirmed {
  assertion?: unknown; // left out on the plain button
  method: ConfirmMethod;
}

export interface PasskeyGate {
  status(): PasskeyStatus;
  subscribe(listener: () => void): () => void;
  /**
   * Confirms a grant. Resolves to what to send, or to null when this attempt just found the passkey
   * routes missing: the screen now shows the plain button and the customer presses it again.
   * Nothing is sent to the bank in that case.
   */
  confirm(purpose: PasskeyPurpose, hash: string): Promise<Confirmed | null>;
  /** The bank asked for a passkey (401 PASSKEY_REQUIRED): stop offering the plain button. */
  requirePasskey(): void;
  /** The signed-in account has a passkey or not, as the bank says (GET /api/session). */
  sync(registered: boolean): void;
}

export function createPasskeyGate(
  api: Pick<QediApi, "mode" | "confirmWithPasskey">,
  registered: () => boolean,
  remember: (registered: boolean) => void = () => undefined,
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
      // MOCK: confirm button instead of a passkey when the bank has no WebAuthn routes. The bank takes
      // it only while the customer has no passkey. Real: the passkey assertion for this grant.
      if (status === "missing") return { method: "button" };
      try {
        const assertion = await api.confirmWithPasskey(purpose, hash);
        if (status === "unknown") set("ready");
        return { assertion, method: status === "demo" ? "demo" : "passkey" };
      } catch (err) {
        if (!isNotAvailable(err)) throw err;
        set("missing");
        return null;
      }
    },
    requirePasskey() {
      if (status === "missing") set("unknown");
    },
    sync(on) {
      if (status === "demo") return;
      remember(on);
      set(on ? "ready" : "unknown");
    },
  };
}

/** The bank's WebAuthn routes and the browser's passkey prompts, for `passkeyAssertion`. */
export interface PasskeyClient {
  post<T>(path: string, body?: unknown): Promise<T>;
  /** startRegistration from @simplewebauthn/browser */
  create(options: unknown): Promise<unknown>;
  /** startAuthentication from @simplewebauthn/browser */
  get(options: unknown): Promise<unknown>;
  /** Whether this browser registered the customer's passkey. The bank has no route that says so. */
  flag: { get(): boolean; set(on: boolean): void };
}

const hasCode = (err: unknown, code: string) => err instanceof ApiError && err.code === code;

async function register(c: PasskeyClient): Promise<void> {
  let options: unknown;
  try {
    options = await c.post("/api/webauthn/register/options");
  } catch (err) {
    // The flag was lost (site data cleared), but the bank has the passkey: go on and sign with it.
    if (!hasCode(err, "PASSKEY_EXISTS")) throw err;
    c.flag.set(true);
    return;
  }
  await c.post("/api/webauthn/register/verify", await c.create(options));
  c.flag.set(true);
}

/** Registers the customer's passkey if needed, then asks for an assertion over this grant's hash. */
export async function passkeyAssertion(c: PasskeyClient, purpose: PasskeyPurpose, hash: string): Promise<unknown> {
  if (!c.flag.get()) await register(c);
  let options: unknown;
  try {
    options = await c.post("/api/webauthn/sign/options", { purpose, hash });
  } catch (err) {
    // The flag is stale, for example after the bank's database was reset: register again, then sign.
    if (!hasCode(err, "NO_PASSKEY")) throw err;
    c.flag.set(false);
    await register(c);
    options = await c.post("/api/webauthn/sign/options", { purpose, hash });
  }
  return c.get(options);
}

/**
 * What to tell the customer when a confirmation didn't go through and pressing the button again is the fix:
 * the bank refused the assertion (single use, 5 minutes), or the customer closed the passkey prompt.
 */
export function confirmAgainText(err: unknown): string | undefined {
  if (hasCode(err, "PASSKEY_REQUIRED")) return t.passkey.required;
  if (hasCode(err, "PASSKEY_INVALID")) return t.passkey.invalid;
  if (err instanceof Error && err.name === "NotAllowedError") return t.passkey.cancelled;
  return undefined;
}

/** Turns a refused or cancelled confirmation into the "confirm again" text; other errors pass through. */
export function explainConfirmError(err: unknown, gate: Pick<PasskeyGate, "requirePasskey">): unknown {
  const again = confirmAgainText(err);
  if (!again) return err;
  if (hasCode(err, "PASSKEY_REQUIRED")) gate.requirePasskey();
  return new Error(again);
}

/** What goes to the bank with the grant: the assertion, when there is one, and nothing else. */
export const assertionOf = (c: Confirmed): { assertion?: unknown } => (c.assertion === undefined ? {} : { assertion: c.assertion });

// The method each rule was confirmed with, kept in this browser after the bank accepted the rule.
// Only for the label: the bank keeps the assertion itself. Nothing secret is stored here.
type Store = Pick<Storage, "getItem" | "setItem">;
const methodKey = (ruleId: string) => `qedi.rule.method.${ruleId}`;
const METHODS: readonly string[] = ["passkey", "button", "demo"];
const storeOf = (store?: Store): Store | undefined => store ?? (typeof localStorage === "undefined" ? undefined : localStorage);

export function rememberMethod(ruleId: string, method: ConfirmMethod, store?: Store): void {
  try {
    storeOf(store)?.setItem(methodKey(ruleId), method);
  } catch {
    // storage blocked: the label just won't name the method
  }
}

/** undefined when this browser didn't confirm the rule, or forgot: the label then names no method. */
export function methodOf(ruleId: string, store?: Store): ConfirmMethod | undefined {
  try {
    const value = storeOf(store)?.getItem(methodKey(ruleId));
    return value && METHODS.includes(value) ? (value as ConfirmMethod) : undefined;
  } catch {
    return undefined;
  }
}
