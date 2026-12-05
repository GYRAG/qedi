import { useState } from "react";
import { Fingerprint, KeyRound, Sparkles } from "lucide-react";
import { api, CATEGORY_KA, lari, type Rule, type RuleRow } from "../api";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { ProgressBar } from "../components/ProgressBar";
import { Sheet } from "../components/Sheet";
import { SkeletonLines } from "../components/Skeleton";
import { EmptyState } from "../components/EmptyState";
import { useToast } from "../components/Toast";

const EXAMPLE = "ჩემს აგენტს ნება მიეცი თვეში 300 ლარამდე იყიდოს საკვები და საოჯახო ნივთები სუპერმარკეტში, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი. მეტზე მკითხოს.";

/** Rule conditions as chips: the customer reads the rule at a glance. */
export function RuleChips({ rule }: { rule: Rule }) {
  return (
    <div className="chip-row" aria-label="წესის პირობები">
      {rule.period && <Chip>{lari(rule.period.budget_tetri)} / {rule.period.kind === "month" ? "თვე" : rule.period.kind === "week" ? "კვირა" : rule.period.kind}</Chip>}
      {rule.per_order_max_tetri ? <Chip>{lari(rule.per_order_max_tetri)} / შეკვეთა</Chip> : null}
      {rule.categories.map((c) => <Chip key={c}>{CATEGORY_KA[c] ?? c}</Chip>)}
      <Chip>{rule.over_limit === "ask" ? "ლიმიტს ზემოთ: მკითხოს" : "ლიმიტს ზემოთ: უარი"}</Chip>
      <Chip>ვადა {new Date(rule.expires_at).toLocaleDateString("ka-GE")}</Chip>
      <Chip>{rule.funding.masked}</Chip>
    </div>
  );
}

/** Turn a technical failure into one sentence the customer can act on. */
function draftError(raw: string) {
  if (/authentication|api ?key|credential|anthropic|gemini/i.test(raw))
    return "წესის გადაყვანა ვერ მოხერხდა: აგენტის მოდელის გასაღები არ არის დაყენებული (GEMINI_API_KEY ან ANTHROPIC_API_KEY). სადემოში ეს გასაღები საჭიროა მხოლოდ წესის ტექსტის გადასაყვანად.";
  if (/failed to fetch|502|503|504|network/i.test(raw))
    return "აგენტის სერვისი არ პასუხობს (:4200). გაუშვით npm run demo services/agent-ში და სცადეთ ხელახლა.";
  return "წესის გადაყვანა ვერ მოხერხდა. სცადეთ ხელახლა ან შეცვალეთ ტექსტი.";
}

export function RulesScreen({ rules, onChanged }: { rules: RuleRow[] | null; onChanged: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(EXAMPLE);
  const [drafting, setDrafting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState<{ rule: Rule; summary: string } | null>(null);
  const [note, setNote] = useState<{ tone: "ask" | "no"; text: string } | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const active = rules?.find((r) => r.key_status === "active");
  const older = rules?.filter((r) => r !== active) ?? [];

  async function makeDraft() {
    setDrafting(true); setNote(null); setDraft(null);
    try {
      const d = await api.draft(text);
      if ("needs_clarification" in d) setNote({ tone: "ask", text: d.needs_clarification });
      else setDraft(d);
    } catch (e) {
      setNote({ tone: "no", text: draftError((e as Error).message) });
    }
    setDrafting(false);
  }

  async function confirm() {
    if (!draft) return;
    setConfirming(true);
    try {
      await api.confirmRule(draft.rule);
      setDraft(null);
      toast.show("წესი ჩაირთო. აგენტმა ახალი გასაღები მიიღო, ძველი გაუქმდა.", "ok");
      onChanged();
    } catch (e) {
      setNote({ tone: "no", text: `ვერ ჩაირთო: ${(e as Error).message}` });
    }
    setConfirming(false);
  }

  async function revoke() {
    if (!active) return;
    setRevoking(true);
    try {
      await api.revoke(active.key_id);
      setRevokeOpen(false);
      toast.show("აგენტის გასაღები გაუქმდა. შემდეგი გადახდა უარყოფილი იქნება.", "ok");
      onChanged();
    } catch (e) {
      toast.show(`ვერ გაუქმდა: ${(e as Error).message}`, "no");
    }
    setRevoking(false);
  }

  return (
    <section className="rules-grid" aria-label="წესები">
      <div style={{ display: "grid", gap: "var(--s-5)", alignContent: "start" }}>
        {rules === null ? (
          <div className="card"><SkeletonLines rows={4} /></div>
        ) : active ? (
          <div className="card" style={{ borderColor: "var(--primary-soft)" }}>
            <div className="card__head">
              <div>
                <div className="card__eyebrow">მოქმედი წესი</div>
                <p className="rule-summary">{active.summary}</p>
              </div>
              <Badge tone="ok">აქტიური</Badge>
            </div>
            {active.rule.period && (
              <div style={{ display: "grid", gap: "var(--s-2)", margin: "var(--s-4) 0" }}>
                <ProgressBar
                  value={(active.spent_tetri / active.rule.period.budget_tetri) * 100}
                  label="დახარჯული თვის ბიუჯეტიდან"
                  tone={active.spent_tetri > active.rule.period.budget_tetri ? "ask" : undefined}
                />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--fs-sm)", color: "var(--ink-2)", gap: "var(--s-2)", flexWrap: "wrap" }}>
                  <span>დახარჯულია {lari(active.spent_tetri)}</span>
                  <span>დარჩა {lari(active.remaining.period_tetri ?? 0)} / {lari(active.rule.period.budget_tetri)}</span>
                </div>
              </div>
            )}
            <RuleChips rule={active.rule} />
            <div className="form-row" style={{ marginTop: "var(--s-5)" }}>
              <Button variant="danger" icon={<KeyRound aria-hidden="true" />} onClick={() => setRevokeOpen(true)}>
                აგენტის გასაღების გაუქმება
              </Button>
            </div>
          </div>
        ) : (
          <div className="card card--muted">
            <EmptyState icon={<KeyRound aria-hidden="true" />}>
              აქტიური წესი არ არის. აგენტი ვერაფერს გადაიხდის, სანამ წესს არ დაადასტურებთ.
            </EmptyState>
          </div>
        )}

        {older.length > 0 && (
          <details className="old-rules card">
            <summary>ძველი წესები ({older.length})</summary>
            <ul>
              {older.map((r) => (
                <li key={r.key_id}>
                  <Badge tone="neutral">გაუქმებული</Badge>
                  <span>{r.summary}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="card">
        <div className="card__eyebrow">ახალი წესი</div>
        <h2 style={{ fontSize: "var(--fs-xl)" }}>დაწერეთ ჩვეულებრივად</h2>
        <p style={{ color: "var(--ink-2)", fontSize: "var(--fs-sm)", margin: "var(--s-2) 0 var(--s-4)" }}>
          ბანკი წესს ზუსტ პირობებად გადააქცევს და თქვენ დაადასტურებთ.
        </p>
        <label className="sr-only" htmlFor="rule-text">წესის ტექსტი</label>
        <textarea id="rule-text" className="textarea" value={text} onChange={(e) => setText(e.target.value)} rows={4} />
        <div className="form-row">
          <Button variant="primary" disabled={!text.trim()} loading={drafting} icon={<Sparkles aria-hidden="true" />} onClick={makeDraft}>
            {drafting ? "ვამუშავებ…" : "წესად გადაქცევა"}
          </Button>
        </div>

        {drafting && <div style={{ marginTop: "var(--s-4)" }}><SkeletonLines rows={3} /></div>}

        {note && (
          <div className={`notice notice--${note.tone}`} role="status" style={{ marginTop: "var(--s-4)" }}>
            <span className="notice__body">{note.text}</span>
          </div>
        )}

        {draft && (
          <div className="draft" aria-live="polite">
            <div className="card__eyebrow">ასე გავიგე:</div>
            <p className="draft__summary">{draft.summary}</p>
            <RuleChips rule={draft.rule} />
            <div className="form-row">
              <Button variant="primary" icon={<Fingerprint aria-hidden="true" />} loading={confirming} onClick={confirm}>
                დადასტურება passkey-ით
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)} disabled={confirming}>გაუქმება</Button>
            </div>
            <p style={{ fontSize: "var(--fs-xs)", color: "var(--ink-2)" }}>
              სადემოში passkey-ს ნაცვლად ღილაკია. რეალურად წესი თქვენი მოწყობილობის passkey-ით დაიდება.
            </p>
          </div>
        )}
      </div>

      <Sheet open={revokeOpen} onClose={() => setRevokeOpen(false)} title="აგენტის გასაღების გაუქმება" variant="dialog" dismissible={!revoking}>
        <p style={{ color: "var(--ink)" }}>აგენტი ვეღარ გადაიხდის. დარწმუნებული ხარ?</p>
        <div className="dialog__actions">
          <Button variant="secondary" onClick={() => setRevokeOpen(false)} disabled={revoking}>გაუქმება</Button>
          <Button variant="danger" loading={revoking} onClick={revoke}>დიახ, გააუქმე</Button>
        </div>
      </Sheet>
    </section>
  );
}
