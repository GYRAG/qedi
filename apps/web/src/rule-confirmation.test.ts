import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createConfirmedRule, ruleConfirmation } from "./rule-confirmation";
import type { QediApi } from "./api/types";

const body = { rule: {}, agent_id: "agent_demo", agent_public_key: "public" } as Parameters<QediApi["createRule"]>[0];
const storage = () => {
  const rows = new Map<string, string>();
  return { getItem: (k: string) => rows.get(k) ?? null, setItem: (k: string, v: string) => { rows.set(k, v); } };
};
const created = (id: string) => ({ rule_id: id, key_id: "key_test", secret: "test-only" });

test("accepted methods survive reload and later enrollment does not rewrite an older grant", async () => {
  const store = storage();
  await createConfirmedRule({ mode: "live", createRule: async () => created("demo") }, body, store);
  store.setItem("qedi.passkey.registered", "1");
  await createConfirmedRule({ mode: "live", createRule: async () => created("signed") }, { ...body, assertion: { id: "test" } }, store);
  assert.equal(ruleConfirmation("demo", store), "demo-button");
  assert.equal(ruleConfirmation("signed", store), "passkey");
  assert.equal(ruleConfirmation("older-or-other-browser", store), undefined);
  assert.equal(store.getItem("qedi.rule-confirmation.signed"), "passkey");
});

test("a rejected grant cannot leave a successful confirmation record; mock assertions are not passkeys", async () => {
  const store = storage();
  await assert.rejects(createConfirmedRule({ mode: "live", createRule: async () => { throw new Error("BAD_ASSERTION"); } }, { ...body, assertion: {} }, store));
  assert.equal(ruleConfirmation("signed", store), undefined);
  await createConfirmedRule({ mode: "mock", createRule: async () => created("preview") }, { ...body, assertion: {} }, store);
  assert.equal(ruleConfirmation("preview", store), "demo-button");
});

test("unavailable or malformed local evidence stays unknown without losing an issued key", async () => {
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.deepEqual(await createConfirmedRule({ mode: "live", createRule: async () => created("ok") }, body, blocked), created("ok"));
  assert.equal(ruleConfirmation("ok", blocked), undefined);
  assert.equal(ruleConfirmation("old", { ...storage(), getItem: () => "enrolled" }), undefined);
});
