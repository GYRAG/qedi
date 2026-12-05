import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, NOT_AVAILABLE } from "./api/types";
import { createPasskeyGate } from "./passkey";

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

  assert.deepEqual(await gate.confirm("approval", "h2"), {}, "then confirms without an assertion");
  assert.deepEqual(calls, ["rule"], "and no longer asks for a passkey");
});

test("a working passkey returns its assertion", async () => {
  const { api } = fakeApi(async () => ({ id: "cred" }));
  const gate = createPasskeyGate(api, () => false);
  assert.deepEqual(await gate.confirm("rule", "h"), { assertion: { id: "cred" } });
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

test("the mock is labelled as the demo", () => {
  const gate = createPasskeyGate({ mode: "mock", confirmWithPasskey: async () => ({}) }, () => false);
  assert.equal(gate.status(), "demo");
});
