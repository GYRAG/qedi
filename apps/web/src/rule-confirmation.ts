import type { QediApi, RuleCreated } from "./api/types";

export type RuleConfirmation = "passkey" | "demo-button";
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const key = (ruleId: string) => `qedi.rule-confirmation.${ruleId}`;

// Presentation evidence for this browser, not authorization. Never infer a historical
// grant's method from today's passkey-enrollment flag. No secrets or assertions stored.
export function ruleConfirmation(ruleId: string, storage?: Storage): RuleConfirmation | undefined {
  try {
    const value = (storage ?? localStorage).getItem(key(ruleId));
    return value === "passkey" || value === "demo-button" ? value : undefined;
  } catch { return undefined; }
}

export async function createConfirmedRule(
  api: Pick<QediApi, "mode" | "createRule">,
  body: Parameters<QediApi["createRule"]>[0],
  storage?: Storage,
): Promise<RuleCreated> {
  // Only remember after the bank has accepted this grant. A failed/cancelled passkey
  // or rejected rule cannot produce a successful-confirmation label.
  const created = await api.createRule(body);
  const method: RuleConfirmation = api.mode === "live" && body.assertion ? "passkey" : "demo-button";
  try { (storage ?? localStorage).setItem(key(created.rule_id), method); }
  catch { /* Private/cleared storage: show unknown, never block an already-created key. */ }
  return created;
}
