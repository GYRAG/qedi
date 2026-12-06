import { useEffect, useState } from "react";
import type { RuleGrant } from "@qedi/shared";
import { api, passkeys, type AgentIdentity, type DraftResult } from "../api";
import { PasskeyButton, PasskeyFallbackNote } from "../components/Passkey";
import { Button, ErrorText, Icon, Notice, useAction } from "../components/ui";
import { useDemoInfo } from "../components/DemoMode";
import { grantHash } from "../hash";
import { assertionOf, explainConfirmError } from "../passkey";
import { t } from "../strings";
import { createConfirmedRule } from "../rule-confirmation";
import { RuleLimits } from "../components/PaymentSummary";
import { summaryParts } from "../view";

type Draft = Extract<DraftResult, { rule: unknown }>;

type Handoff = "sending" | "done" | "failed";

type Step =
  | { kind: "write"; question?: string }
  | { kind: "check"; draft: Draft; agent: AgentIdentity }
  // The secret lives only in this component's memory: never in storage, never sent anywhere but the agent.
  | { kind: "issued"; keyId: string; secret: string; handoff: Handoff };

/** Georgian text → drafted rule → passkey confirmation → agent key handed to the agent (PLAN.md §6). */
export function RuleSetup({
  replaceKeyId,
  onCreated,
  onDone,
  onCancel,
  onGuard,
}: {
  /** The active key the new rule replaces. The bank allows one active key, so it is revoked first. */
  replaceKeyId?: string;
  onCreated: () => void;
  onDone: () => void;
  onCancel: () => void;
  /** Sets or clears the dialog's close warning. */
  onGuard?: (warning?: string) => void;
}) {
  const info = useDemoInfo();
  const allowFreeTextExamples = api.mode === "mock" || (info !== undefined && info.model !== "fixture");
  const suggestions = allowFreeTextExamples ? [t.setup.askRule, t.setup.fixtureRule] : [t.setup.fixtureRule];
  const [text, setText] = useState("");
  const [step, setStep] = useState<Step>({ kind: "write" });
  const { busy, error, run } = useAction();
  const handoff = useAction();

  // Until the agent has the key, closing the dialog would lose the only copy of the secret.
  const unsafeToClose = step.kind === "issued" && step.handoff !== "done";
  useEffect(() => {
    onGuard?.(unsafeToClose ? t.setup.closeWarning : undefined);
    return () => onGuard?.(undefined);
  }, [unsafeToClose, onGuard]);

  // Handing the key to the agent is its own step, retried on its own: if it fails, the key
  // already exists and its secret stays in this component until handoff.
  const handOver = (keyId: string, secret: string) =>
    handoff.run(async () => {
      setStep({ kind: "issued", keyId, secret, handoff: "sending" });
      try {
        await api.handKeyToAgent({ key_id: keyId, secret });
        setStep({ kind: "issued", keyId, secret, handoff: "done" });
      } catch (err) {
        setStep({ kind: "issued", keyId, secret, handoff: "failed" });
        throw err;
      }
    });

  const draft = () =>
    run(async () => {
      const result = await api.draftRule(text);
      if ("needs_clarification" in result) {
        setStep({ kind: "write", question: result.needs_clarification });
        return;
      }
      // The agent's identity comes first, so one confirmation covers the rule and the agent.
      const agent = await api.agentIdentity();
      setStep({ kind: "check", draft: result, agent });
    });

  const confirm = (s: Extract<Step, { kind: "check" }>) =>
    run(async () => {
      // The passkey confirms the RuleGrant: the rule and the agent it's for (AGENTS.md §5).
      const grant: RuleGrant = { rule: s.draft.rule, agent_id: s.agent.agent_id, agent_public_key: s.agent.public_key };
      let created;
      try {
        const confirmed = await passkeys.confirm("rule", await grantHash(grant));
        if (!confirmed) return; // no passkey routes: the button turns into a plain confirm
        // TODO(bank): the bank allows one active key, so the old one is revoked first (revoking twice is
        // harmless, so pressing again is safe). Switch to an atomic "replace key" when the bank has one (#9).
        if (replaceKeyId) await api.revokeKey(replaceKeyId);
        created = await createConfirmedRule(api, { ...grant, ...assertionOf(confirmed) });
      } catch (err) {
        throw explainConfirmError(err, passkeys);
      }
      // Keep the credential in memory for handoff retries.
      setStep({ kind: "issued", keyId: created.key_id, secret: created.secret, handoff: "sending" });
      onCreated();
      void handOver(created.key_id, created.secret);
    });

  return (
    <div className="setup" data-step={step.kind}>
      {step.kind === "write" && (
        <>
          <label className="q-field">
            <span>{t.setup.prompt}</span>
            <textarea
              className="q-input"
              rows={4}
              value={text}
              placeholder={allowFreeTextExamples ? t.setup.example : t.setup.fixtureRule}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="setup-suggestions" role="group" aria-label={t.setup.suggestionsLabel}>
            <span className="q-hint">{t.setup.suggestionsLabel}</span>
            {suggestions.map((suggestion) => (
              <button key={suggestion} type="button" className="chat-suggestion" aria-pressed={text === suggestion} onClick={() => setText(suggestion)}>
                {suggestion}
              </button>
            ))}
          </div>
          {step.question && (
            <Notice tone="attention" icon="ask">
              <strong>{t.setup.clarify}</strong>
              <p>{step.question}</p>
            </Notice>
          )}
          <div className="sheet-actions">
            <Button tone="quiet" onClick={onCancel}>
              {t.cancel}
            </Button>
            <Button tone="action" busy={busy} disabled={!text.trim()} onClick={draft}>
              {t.setup.draft}
            </Button>
          </div>
        </>
      )}

      {step.kind === "check" && (
        <>
          <div className="setup-review-scroll">
          <h3 className="setup-sub">{t.setup.checkHeading}</h3>
          <p className="q-hint">{t.setup.checkNote}</p>
          <RuleLimits rule={step.draft.rule} />
          {/* The bank's own summary, word for word: the customer confirms exactly what the checks enforce (AGENTS.md §5). */}
          <ul className="summary-lines">
            {summaryParts(step.draft.summary).map((part) => (
              <li key={part}>
                <Icon name="check" size="sm" />
                {part}
              </li>
            ))}
          </ul>
          <p className="agent-line">
            <Icon name="key" size="sm" />
            {t.setup.agent}: <b>{step.agent.agent_id === "agent_demo" ? t.shoppingAgent : step.agent.agent_id}</b>
          </p>
          </div>
          <div className="setup-review-footer">
          <p className="grant-consequence">{t.setup.consequence}</p>
          <PasskeyFallbackNote />
          <div className="sheet-actions">
            <Button tone="quiet" onClick={() => setStep({ kind: "write" })}>
              {t.back}
            </Button>
            <PasskeyButton busy={busy} disabled={!step.draft.summary.trim()} onClick={() => confirm(step)} />
          </div>
          </div>
        </>
      )}

      {step.kind === "issued" && (
        <>
          <Notice tone="positive" icon="check">
            {t.setup.issued}
          </Notice>
          <p className="handoff" data-state={step.handoff} role="status">
            {t.setup.handoff[step.handoff]}
          </p>
          <div className="sheet-actions">
            {step.handoff === "failed" && (
              <Button tone="quiet" busy={handoff.busy} onClick={() => handOver(step.keyId, step.secret)}>
                {t.setup.handoffRetry}
              </Button>
            )}
            <Button tone="ink" disabled={step.handoff === "sending"} onClick={onDone}>
              {t.done}
            </Button>
          </div>
        </>
      )}

      <ErrorText error={error ?? handoff.error} />
    </div>
  );
}
