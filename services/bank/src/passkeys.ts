import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { z } from "zod";
import { CUSTOMER_ID, URLS, canonical, sha256Hex } from "@qedi/shared/node";
import type { Db } from "./db";
import { BankError } from "./ports";

// The demo customer's passkey (AGENTS.md §5). An assertion confirms one RuleGrant or ApprovalGrant: its challenge is
// bound to the grant's hash, used once, and valid for 5 minutes. Raw assertions are stored, never logged.
const RP_ID = "localhost";
const ORIGIN = URLS.web;
const TTL_MS = 5 * 60_000;

const SignInput = z.strictObject({ purpose: z.enum(["rule", "approval"]), hash: z.string().regex(/^[a-f0-9]{64}$/) });
type PasskeyRow = { id: string; public_key: Buffer; counter: number; transports: string };

/** A verified assertion that hasn't been used yet. `use()` spends it inside the caller's transaction. */
export type Confirmation = { challenge: string; credential_id: string; counter: number; assertion: unknown };

const invalid = () => new BankError(401, "PASSKEY_INVALID", "This passkey confirmation doesn't match what was shown, or it has expired or been used");

export function createPasskeys(db: Db, now: () => Date) {
  const iso = () => now().toISOString();
  const credentials = () => db.prepare("SELECT * FROM passkeys WHERE customer_id = ?").all(CUSTOMER_ID) as PasskeyRow[];
  const transports = (c: PasskeyRow) => JSON.parse(c.transports) as AuthenticatorTransport[];
  const open = (challenge: string, purpose: string) => db.prepare(
    "SELECT hash FROM passkey_challenges WHERE challenge = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?",
  ).get(challenge, purpose, iso()) as { hash: string | null } | undefined;
  const issue = (challenge: string, purpose: string, hash: string | null, expires_at: string) =>
    db.prepare("INSERT INTO passkey_challenges (challenge, purpose, hash, expires_at) VALUES (?, ?, ?, ?)").run(challenge, purpose, hash, expires_at);
  const expiry = () => new Date(now().getTime() + TTL_MS).toISOString();

  // Single use: spending a challenge twice fails, so a replayed assertion is refused.
  function spend(challenge: string, subject_id: string, assertion: unknown, shown: string) {
    const r = db.prepare("UPDATE passkey_challenges SET used_at = ?, subject_id = ?, assertion = ?, shown = ? WHERE challenge = ? AND used_at IS NULL")
      .run(iso(), subject_id, JSON.stringify(assertion), shown, challenge);
    if (r.changes !== 1) throw invalid();
  }

  async function registerOptions() {
    // MOCK: the demo customer has no bank sign-in, so the first passkey registered is trusted and no second one is taken.
    // Real: the customer signs in to the bank before adding a passkey.
    if (credentials().length) throw new BankError(409, "PASSKEY_EXISTS", "This customer already has a passkey");
    const options = await generateRegistrationOptions({
      rpName: "Qedi", rpID: RP_ID, userName: CUSTOMER_ID, attestationType: "none",
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    });
    issue(options.challenge, "register", null, expiry());
    return options;
  }

  async function registerVerify(body: unknown) {
    const response = body as RegistrationResponseJSON;
    const v = await verifyRegistrationResponse({
      response, expectedChallenge: c => !!open(c, "register"), expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
    }).catch(() => undefined);
    if (!v?.verified) throw invalid();
    const { credential } = v.registrationInfo;
    db.transaction(() => {
      spend(decodeClientDataJSON(response.response.clientDataJSON).challenge, credential.id, null, "registration");
      if (credentials().length) throw new BankError(409, "PASSKEY_EXISTS", "This customer already has a passkey");
      db.prepare("INSERT INTO passkeys (id, customer_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(credential.id, CUSTOMER_ID, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), iso());
    }).immediate();
    return { ok: true };
  }

  /** `isPendingApproval` says whether an approval waiting for the customer has a grant with this hash. */
  async function signOptions(body: unknown, isPendingApproval: (hash: string) => boolean) {
    const parsed = SignInput.safeParse(body);
    if (!parsed.success) throw new BankError(400, "INVALID_REQUEST", z.prettifyError(parsed.error));
    const { purpose, hash } = parsed.data;
    if (purpose === "approval" && !isPendingApproval(hash)) throw new BankError(404, "NOT_FOUND", "No pending approval has this grant");
    const creds = credentials();
    if (!creds.length) throw new BankError(409, "NO_PASSKEY", "Register a passkey first");
    const expires_at = expiry();
    const challenge = sha256Hex(canonical({ purpose, hash, customer_id: CUSTOMER_ID, nonce: randomBytes(16).toString("base64url"), expires_at }));
    const options = await generateAuthenticationOptions({
      rpID: RP_ID, challenge: new Uint8Array(Buffer.from(challenge, "hex")), userVerification: "required",
      allowCredentials: creds.map(c => ({ id: c.id, transports: transports(c) })),
    });
    issue(options.challenge, purpose, hash, expires_at);
    return options;
  }

  /** Verifies an assertion for this grant: right passkey, origin, RP ID, user verified, and a live challenge issued for this hash. */
  async function check(purpose: "rule" | "approval", hash: string, assertion: unknown): Promise<Confirmation> {
    if (assertion === undefined) throw new BankError(401, "PASSKEY_REQUIRED", "Confirm with your passkey");
    const response = assertion as AuthenticationResponseJSON;
    const cred = typeof response?.id === "string"
      ? db.prepare("SELECT * FROM passkeys WHERE id = ? AND customer_id = ?").get(response.id, CUSTOMER_ID) as PasskeyRow | undefined
      : undefined;
    if (!cred) throw invalid();
    const v = await verifyAuthenticationResponse({
      response, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
      expectedChallenge: c => open(c, purpose)?.hash === hash,
      credential: { id: cred.id, publicKey: new Uint8Array(cred.public_key), counter: cred.counter, transports: transports(cred) },
    }).catch(() => undefined);
    if (!v?.verified) throw invalid();
    return { challenge: decodeClientDataJSON(response.response.clientDataJSON).challenge, credential_id: cred.id, counter: v.authenticationInfo.newCounter, assertion };
  }

  /** Spends a checked confirmation, inside the transaction that does what it confirms. Stores it with what was shown. */
  function use(c: Confirmation, subject_id: string, shown: string) {
    spend(c.challenge, subject_id, c.assertion, shown);
    db.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").run(c.counter, c.credential_id);
  }

  // MOCK: until the customer registers a passkey, rules and approvals go through without one (the confirm-button
  // fallback, AGENTS.md cut order). Real: the customer registers a passkey on joining, so one is always required.
  const required = () => credentials().length > 0;

  return { registerOptions, registerVerify, signOptions, check, use, required };
}
