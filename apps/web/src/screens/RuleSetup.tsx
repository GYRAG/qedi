import { useState } from "react";
import type { RuleGrant } from "@qedi/shared";
import { api, type AgentIdentity, type DraftResult } from "../api";
import { Button, ErrorText, Icon, Notice, useAction } from "../components/ui";
import { grantHash } from "../hash";
import { t } from "../strings";
import { ruleLines } from "../view";

type Draft = Extract<DraftResult, { rule: unknown }>;

type Step =
  | { kind: "write"; question?: string }
  | { kind: "check"; draft: Draft; agent: AgentIdentity }
  | { kind: "issued"; secret: string };

/** Georgian text → drafted rule → passkey confirmation → agent key handed to the agent (PLAN.md §6). */
export function RuleSetup({
  replaceKeyId,
  onCreated,
  onDone,
  onCancel,
}: {
  /** The active key the new rule replaces. The bank allows one active key, so it is revoked first. */
  replaceKeyId?: string;
  onCreated: () => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [step, setStep] = useState<Step>({ kind: "write" });
  const { busy, error, run } = useAction();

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
      const assertion = await api.confirmWithPasskey("rule", await grantHash(grant));
      if (replaceKeyId) await api.revokeKey(replaceKeyId);
      const created = await api.createRule({ ...grant, assertion });
      await api.handKeyToAgent({ key_id: created.key_id, secret: created.secret });
      setStep({ kind: "issued", secret: created.secret });
      onCreated();
    });

  return (
    <div className="setup">
      {step.kind === "write" && (
        <>
          <label className="q-field">
            <span>{t.setup.prompt}</span>
            <textarea
              className="q-input"
              rows={4}
              value={text}
              placeholder={t.setup.example}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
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
          <h3 className="setup-sub">{t.setup.checkHeading}</h3>
          <p className="q-hint">{t.setup.checkNote}</p>
          <ul className="rule-lines">
            {[...ruleLines(step.draft.rule), { icon: "key" as const, label: t.setup.agent, value: step.agent.agent_id }].map((line) => (
              <li key={line.label}>
                <span className="line-icon">
                  <Icon name={line.icon} />
                </span>
                <span>
                  <small>{line.label}</small>
                  <b>{line.value}</b>
                </span>
              </li>
            ))}
          </ul>
          <div className="sheet-actions">
            <Button tone="quiet" onClick={() => setStep({ kind: "write" })}>
              {t.back}
            </Button>
            <Button tone="action" icon="lock" busy={busy} onClick={() => confirm(step)}>
              {api.mode === "mock" ? t.passkey.confirmMock : t.passkey.confirm}
            </Button>
          </div>
        </>
      )}

      {step.kind === "issued" && (
        <>
          <Notice tone="positive" icon="check">
            {t.setup.issued}
          </Notice>
          <p className="q-hint">{t.setup.secretOnce}</p>
          <code className="secret">{step.secret}</code>
          <div className="sheet-actions">
            <Button tone="ink" onClick={onDone}>
              {t.done}
            </Button>
          </div>
        </>
      )}

      <ErrorText error={error} />
    </div>
  );
}
