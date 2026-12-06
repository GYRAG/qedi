// The sign-in state the app shell follows, and the words for a passkey sign-in or addition that didn't work.

import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { liveApi } from "./api/live";
import { ApiError, type SessionView } from "./api/types";
import { createPasskeyGate } from "./passkey";
import { addPasskeyProblem, addRetryHelps, createSessionStore, needsReauth, signInProblem } from "./session";
import { t } from "./strings";

const signedIn = (passkeys: number): SessionView => ({ signed_in: true, customer_id: "cus_demo", method: "demo", fresh_until: "2099-01-01T00:00:00.000Z", passkeys });
const domError = (name: string) => Object.assign(new Error(name), { name });

function fakeApi(view: SessionView | Error) {
  let expire = () => {};
  return {
    session: async () => {
      if (view instanceof Error) throw view;
      return view;
    },
    onSignInRequired(listener: () => void) {
      expire = listener;
      return () => {};
    },
    expire: () => expire(),
  };
}

test("the shell follows the bank: signed out until a session, signed out with a note once the bank says it ended", async () => {
  const api = fakeApi(signedIn(1));
  const synced: boolean[] = [];
  const store = createSessionStore(api, { sync: (on) => synced.push(on) });
  assert.equal(store.get().status, "loading");
  await store.refresh();
  assert.equal(store.get().status, "signed-in");
  assert.deepEqual(synced, [true]);   // the account has a passkey: confirmations ask for it

  api.expire();
  assert.deepEqual(store.get(), { status: "signed-out", notice: t.account.expired });
  store.apply(signedIn(0));
  assert.deepEqual(synced, [true, false]);
  store.apply({ signed_in: false });
  assert.deepEqual(store.get(), { status: "signed-out" });
});

test("a bank that can't be reached shows the sign-in screen with a note, not a blank page", async () => {
  const store = createSessionStore(fakeApi(new TypeError("fetch failed")), { sync: () => {} });
  await store.refresh();
  assert.deepEqual(store.get(), { status: "signed-out", notice: t.account.unreachable });
});

test("a closed or empty passkey prompt reads as 'try again', and the bank's refusals have their own words", () => {
  assert.equal(signInProblem(domError("NotAllowedError")), t.account.cancelled);
  assert.equal(signInProblem(domError("AbortError")), t.account.cancelled);
  assert.equal(signInProblem(new ApiError("PASSKEY_INVALID", "expired or used")), t.account.invalid);
  assert.equal(signInProblem(domError("SecurityError")), t.account.unsupported);
  assert.equal(addPasskeyProblem(domError("InvalidStateError")), t.account.addExists);
  assert.equal(addPasskeyProblem(domError("NotAllowedError")), t.account.addCancelled);
  // A device that already holds the customer's passkey says so; pressing "try again" there would only repeat it.
  assert.equal(addRetryHelps(domError("InvalidStateError")), false);
  assert.equal(addRetryHelps(domError("NotAllowedError")), true);
  assert.equal(addRetryHelps(new ApiError("PASSKEY_INVALID", "expired or used")), true);
  assert.equal(needsReauth(new ApiError("REAUTH_REQUIRED", "sign in again")), true);
  assert.equal(needsReauth(new ApiError("SIGN_IN_REQUIRED", "sign in")), false);
});

test("the passkey gate follows the account: ready once the bank says it has a passkey, never in the in-browser demo", () => {
  const remembered: boolean[] = [];
  const live = createPasskeyGate({ mode: "live", confirmWithPasskey: async () => ({}) }, () => false, (on) => remembered.push(on));
  assert.equal(live.status(), "unknown");
  live.sync(true);
  assert.deepEqual([live.status(), remembered], ["ready", [true]]);
  live.sync(false);
  assert.equal(live.status(), "unknown");
  const demo = createPasskeyGate({ mode: "mock", confirmWithPasskey: async () => ({}) }, () => false);
  demo.sync(true);
  assert.equal(demo.status(), "demo");
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("any customer route that answers SIGN_IN_REQUIRED tells the shell", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: "SIGN_IN_REQUIRED", message: "Sign in first" } }), { status: 401 });
  let told = 0;
  const stop = liveApi.onSignInRequired(() => told++);
  await assert.rejects(liveApi.listRules(), (err: unknown) => err instanceof ApiError && err.code === "SIGN_IN_REQUIRED");
  stop();
  await assert.rejects(liveApi.listRules());
  assert.equal(told, 1);
});

test("with the labelled demo button (--demo-confirmation) the bank's passkey refusal reads as 'off in this demo', with no English", async () => {
  // The bank's own answer in that mode (services/bank/src/hackathon.ts), before any passkey prompt opens.
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { code: "NOT_AVAILABLE", message: "Explicit local demo confirmation; no passkey verification" } }), { status: 501 });
  const signIn = await liveApi.signInWithPasskey().catch((err: unknown) => err);
  assert.equal(signInProblem(signIn), t.account.offSignIn);
  const add = await liveApi.addPasskey().catch((err: unknown) => err);
  assert.equal(addPasskeyProblem(add), t.account.offAdd);
});
