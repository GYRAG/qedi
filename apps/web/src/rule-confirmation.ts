import type { QediApi, RuleCreated } from "./api/types";
import { methodOf, rememberMethod, type ConfirmMethod } from "./passkey";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
export const ruleConfirmation = methodOf;

export async function createConfirmedRule(
  api: Pick<QediApi, "mode" | "createRule">,
  body: Parameters<QediApi["createRule"]>[0],
  storage?: Storage,
): Promise<RuleCreated> {
  // Record the method only after acceptance, using the owner's shared presentation store.
  // Mock assertions and enrollment alone are never evidence of a real passkey confirmation.
  const created = await api.createRule(body);
  const method: ConfirmMethod = api.mode === "mock" ? "demo" : body.assertion ? "passkey" : "button";
  rememberMethod(created.rule_id, method, storage);
  return created;
}
