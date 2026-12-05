import { useState } from "react";
import { api, lari, CATEGORY_KA, type Rule, type RuleRow } from "../api";

const EXAMPLE = "ჩემს აგენტს ნება მიეცი თვეში 300 ლარამდე იყიდოს საკვები და საოჯახო ნივთები სუპერმარკეტში, ერთ შეკვეთაზე მაქსიმუმ 100 ლარი. მეტზე მკითხოს.";

export function RulesScreen({ rules, onChanged }: { rules: RuleRow[]; onChanged: () => void }) {
  const [text, setText] = useState(EXAMPLE);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ rule: Rule; summary: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const active = rules.find((r) => r.key_status === "active");
  const older = rules.filter((r) => r !== active);

  async function makeDraft() {
    setBusy(true); setNote(null); setDraft(null);
    try {
      const d = await api.draft(text);
      if ("needs_clarification" in d) setNote(d.needs_clarification);
      else setDraft(d);
    } catch (e) { setNote(`ვერ გადავიყვანე: ${(e as Error).message}`); }
    setBusy(false);
  }

  async function confirm() {
    if (!draft) return;
    setBusy(true);
    try {
      await api.confirmRule(draft.rule);
      setDraft(null); setNote("წესი ჩაირთო. აგენტმა ახალი გასაღები მიიღო, ძველი გაუქმდა."); onChanged();
    } catch (e) { setNote(`ვერ ჩაირთო: ${(e as Error).message}`); }
    setBusy(false);
  }

  async function revoke(keyId: string) {
    await api.revoke(keyId); setNote("აგენტის გასაღები გაუქმდა. შემდეგი გადახდა უარყოფილი იქნება."); onChanged();
  }

  return (
    <section className="stack">
      {active ? <ActiveRule row={active} onRevoke={() => revoke(active.key_id)} /> : (
        <div className="card muted">აქტიური წესი არ არის. აგენტი ვერაფერს გადაიხდის, სანამ წესს არ დაადასტურებთ.</div>
      )}

      <div className="card">
        <h2>ახალი წესი</h2>
        <p className="hint">დაწერეთ ჩვეულებრივად, ქართულად. ბანკი წესს ზუსტ პირობებად გადააქცევს და თქვენ დაადასტურებთ.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} />
        <div className="row"><button className="primary" disabled={busy || !text.trim()} onClick={makeDraft}>{busy && !draft ? "ვამუშავებ…" : "წესად გადაქცევა"}</button></div>
        {note && <div className="note">{note}</div>}
        {draft && (
          <div className="draft">
            <div className="label">ასე გავიგე:</div>
            <p className="summary">{draft.summary}</p>
            <RuleFacts rule={draft.rule} />
            <div className="row">
              <button className="primary" disabled={busy} onClick={confirm}>🔐 დადასტურება passkey-ით</button>
              <button onClick={() => setDraft(null)}>გაუქმება</button>
            </div>
            <p className="hint">სადემოში passkey-ს ნაცვლად ღილაკია. რეალურად წესი თქვენი მოწყობილობის passkey-ით დაიდება.</p>
          </div>
        )}
      </div>

      {older.length > 0 && (
        <div className="card">
          <h3>ძველი წესები</h3>
          {older.map((r) => <div key={r.key_id} className="old"><span className="pill off">გაუქმებული</span> {r.summary}</div>)}
        </div>
      )}
    </section>
  );
}

function ActiveRule({ row, onRevoke }: { row: RuleRow; onRevoke: () => void }) {
  const budget = row.rule.period?.budget_tetri;
  const pct = budget ? Math.min(100, Math.round((row.spent_tetri / budget) * 100)) : 0;
  return (
    <div className="card accent">
      <div className="row between"><h2>მოქმედი წესი</h2><span className="pill on">აქტიური</span></div>
      <p className="summary">{row.summary}</p>
      {budget ? (
        <>
          <div className="meter"><div style={{ width: `${pct}%` }} /></div>
          <div className="row between small"><span>დახარჯულია {lari(row.spent_tetri)}</span><span>დარჩა {lari(row.remaining.period_tetri ?? 0)} / {lari(budget)}</span></div>
        </>
      ) : null}
      <RuleFacts rule={row.rule} />
      <div className="row"><button className="danger" onClick={onRevoke}>აგენტის გასაღების გაუქმება</button></div>
    </div>
  );
}

function RuleFacts({ rule }: { rule: Rule }) {
  return (
    <dl className="facts">
      {rule.period && <><dt>ბიუჯეტი</dt><dd>{lari(rule.period.budget_tetri)} / {rule.period.kind === "month" ? "თვე" : rule.period.kind === "week" ? "კვირა" : rule.period.kind}</dd></>}
      {rule.per_order_max_tetri && <><dt>ერთ შეკვეთაზე</dt><dd>მაქს. {lari(rule.per_order_max_tetri)}</dd></>}
      <dt>კატეგორიები</dt><dd>{rule.categories.map((c) => CATEGORY_KA[c] ?? c).join(", ")}</dd>
      <dt>ლიმიტს ზემოთ</dt><dd>{rule.over_limit === "ask" ? "მკითხოს" : "უარი"}</dd>
      <dt>ანგარიში</dt><dd>შენახული ბარათი {rule.funding.masked}</dd>
      <dt>ვადა</dt><dd>{new Date(rule.expires_at).toLocaleDateString("ka-GE")}</dd>
    </dl>
  );
}
