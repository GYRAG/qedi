import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, NOT_AVAILABLE } from "./api/types";
import { confirmAgainText, createPasskeyGate, explainConfirmError, methodOf, passkeyAssertion, rememberMethod, type PasskeyClient } from "./passkey";
import { t } from "./strings";

const fakeApi = (confirm: () => Promise<unknown>) => {
  const calls: string[] = [];
  return {
    calls,
    api: {
      mode: "live" as const,
      confirmWithPasskey: async (purpose: string) => {
        calls.push(purpose);
        return confirm();
      },
    },
  };
};

test("missing passkey routes switch to the confirm button and send nothing that time", async () => {
  const { api, calls } = fakeApi(async () => {
    throw new ApiError(NOT_AVAILABLE, "POST /api/webauthn/register/options");
  });
  const gate = createPasskeyGate(api, () => false);
  let changes = 0;
  gate.subscribe(() => changes++);

  assert.equal(gate.status(), "unknown");
  assert.equal(await gate.confirm("rule", "h1"), null, "the first press only finds out");
  assert.equal(gate.status(), "missing");
  assert.equal(changes, 1);

  assert.deepEqual(await gate.confirm("approval", "h2"), { method: "button" }, "then confirms without an assertion");
  assert.deepEqual(calls, ["rule"], "and no longer asks for a passkey");
});

test("a working passkey returns its assertion", async () => {
  const { api } = fakeApi(async () => ({ id: "cred" }));
  const gate = createPasskeyGate(api, () => false);
  assert.deepEqual(await gate.confirm("rule", "h"), { assertion: { id: "cred" }, method: "passkey" });
  assert.equal(gate.status(), "ready");
});

test("other passkey failures are errors, not the fallback", async () => {
  const { api } = fakeApi(async () => {
    throw new Error("NotAllowedError: the customer cancelled");
  });
  const gate = createPasskeyGate(api, () => true);
  assert.equal(gate.status(), "ready");
  await assert.rejects(gate.confirm("approval", "h"), /cancelled/);
  assert.equal(gate.status(), "ready");
});

test("the mock is labelled as the demo", async () => {
  const gate = createPasskeyGate({ mode: "mock", confirmWithPasskey: async () => ({}) }, () => false);
  assert.equal(gate.status(), "demo");
  assert.equal((await gate.confirm("rule", "h"))?.method, "demo");
});

test("when the bank asks for a passkey, the plain button goes away", async () => {
  const { api } = fakeApi(async () => {
    throw new ApiError(NOT_AVAILABLE, "POST /api/webauthn/register/options");
  });
  const gate = createPasskeyGate(api, () => false);
  await gate.confirm("rule", "h");
  assert.equal(gate.status(), "missing");
  const err = explainConfirmError(new ApiError("PASSKEY_REQUIRED", "Confirm with your passkey"), gate);
  assert.equal((err as Error).message, t.passkey.required);
  assert.equal(gate.status(), "unknown", "the next press asks for a passkey again");
});

test("a refused or cancelled confirmation asks to confirm again; other errors pass through", () => {
  assert.equal(confirmAgainText(new ApiError("PASSKEY_INVALID", "expired")), t.passkey.invalid);
  const closed = Object.assign(new Error("The operation either timed out or was not allowed"), { name: "NotAllowedError" });
  assert.equal(confirmAgainText(closed), t.passkey.cancelled);
  const other = new ApiError("KEY_EXISTS", "Revoke the active agent key first");
  assert.equal(explainConfirmError(other, { requirePasskey: () => assert.fail("not a passkey error") }), other);
});

// A stand-in for the bank's WebAuthn routes and the browser's prompts.
function fakeBank(opts: { bankHasPasskey: boolean; flag: boolean }) {
  const calls: string[] = [];
  let bankHas = opts.bankHasPasskey;
  let flag = opts.flag;
  const client: PasskeyClient = {
    async post<T>(path: string): Promise<T> {
      calls.push(path);
      if (path === "/api/webauthn/register/options" && bankHas) throw new ApiError("PASSKEY_EXISTS", "This customer already has a passkey");
      if (path === "/api/webauthn/register/verify") bankHas = true;
      if (path === "/api/webauthn/sign/options" && !bankHas) throw new ApiError("NO_PASSKEY", "Register a passkey first");
      return { path } as T;
    },
    create: async () => {
      calls.push("create");
      return { credential: "new" };
    },
    get: async () => {
      calls.push("get");
      return { assertion: "signed" };
    },
    flag: { get: () => flag, set: (on) => void (flag = on) },
  };
  return { client, calls, flag: () => flag };
}

test("a stale flag (the bank's database was reset) registers again, then signs", async () => {
  const bank = fakeBank({ bankHasPasskey: false, flag: true });
  assert.deepEqual(await passkeyAssertion(bank.client, "rule", "h"), { assertion: "signed" });
  assert.deepEqual(bank.calls, [
    "/api/webauthn/sign/options",
    "/api/webauthn/register/options",
    "create",
    "/api/webauthn/register/verify",
    "/api/webauthn/sign/options",
    "get",
  ]);
  assert.equal(bank.flag(), true);
});

test("a lost flag while the bank has the passkey goes straight on to sign", async () => {
  const bank = fakeBank({ bankHasPasskey: true, flag: false });
  assert.deepEqual(await passkeyAssertion(bank.client, "approval", "h"), { assertion: "signed" });
  assert.deepEqual(bank.calls, ["/api/webauthn/register/options", "/api/webauthn/sign/options", "get"]);
  assert.equal(bank.flag(), true, "no second passkey is created");
});

test("each rule remembers the method that confirmed it, and nothing is claimed when unknown", () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  rememberMethod("rule_a", "button", store);
  rememberMethod("rule_b", "passkey", store);
  assert.equal(methodOf("rule_a", store), "button");
  assert.equal(methodOf("rule_b", store), "passkey");
  assert.equal(methodOf("rule_c", store), undefined);
  assert.doesNotMatch(t.key.issued("6 დეკ", methodOf("rule_a", store)), /passkey/);
  assert.match(t.key.issued("6 დეკ", "passkey"), /წვდომის გასაღებით/);
  assert.equal(t.key.issued("6 დეკ", undefined), "გაიცა 6 დეკ");
});
