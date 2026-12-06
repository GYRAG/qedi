import { randomBytes } from "node:crypto";
import { sha256Hex } from "@qedi/shared/node";
import type { Db } from "./db";
import { BankError } from "./ports";

// Customer sessions for the customer app (prototype: not in the AGENTS.md §5 contract yet).
// The browser keeps a random token in an HttpOnly cookie; the bank stores only its SHA-256, like agent key secrets.
// A session counts as fresh for 5 minutes after its sign-in: adding a passkey needs a fresh one.
export const SESSION_TTL_MS = 12 * 60 * 60_000;
export const FRESH_MS = 5 * 60_000;

export type SignInMethod = "demo" | "passkey";

export interface Session {
  id: string;                          // sha256Hex(token)
  customer_id: string;
  method: SignInMethod;
  credential_id: string | null;        // the passkey used, for method "passkey"
  created_at: string;
  authenticated_at: string;
  expires_at: string;
}

export function createSessions(db: Db, now: () => Date) {
  const at = (plusMs = 0) => new Date(now().getTime() + plusMs).toISOString();

  /** Starts a session. The token goes to the browser once and is never stored. */
  function start(customer_id: string, method: SignInMethod, credential_id?: string) {
    const token = randomBytes(32).toString("base64url");
    const session: Session = {
      id: sha256Hex(token), customer_id, method, credential_id: credential_id ?? null,
      created_at: at(), authenticated_at: at(), expires_at: at(SESSION_TTL_MS),
    };
    db.prepare(`INSERT INTO sessions (id, customer_id, method, credential_id, created_at, authenticated_at, expires_at)
      VALUES (@id, @customer_id, @method, @credential_id, @created_at, @authenticated_at, @expires_at)`).run(session);
    return { token, session };
  }

  /** The live session for this token: not ended and not expired. */
  const find = (token?: string): Session | undefined => token
    ? db.prepare(`SELECT id, customer_id, method, credential_id, created_at, authenticated_at, expires_at FROM sessions
        WHERE id = ? AND ended_at IS NULL AND expires_at > ?`).get(sha256Hex(token), at()) as Session | undefined
    : undefined;

  function end(token?: string): Session | undefined {
    const s = find(token);
    if (s) db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ?").run(at(), s.id);
    return s;
  }

  const freshUntil = (s: Session) => new Date(new Date(s.authenticated_at).getTime() + FRESH_MS).toISOString();

  /** A session that signed in within the last 5 minutes, or a 401 that says what to do. */
  function requireFresh(s: Session | undefined): Session {
    if (!s) throw new BankError(401, "SIGN_IN_REQUIRED", "Sign in first");
    if (freshUntil(s) <= at()) throw new BankError(401, "REAUTH_REQUIRED", "Sign in again to add a passkey");
    return s;
  }

  return { start, find, end, freshUntil, requireFresh };
}
