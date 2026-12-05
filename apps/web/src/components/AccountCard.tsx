import { Plus } from "lucide-react";
import { lari, type RuleRow } from "../api";
import { Button } from "./Button";
import { ProgressBar } from "./ProgressBar";
import { Skeleton } from "./Skeleton";

/**
 * The bank card at the top of every app screen: what is left this month, and whether the agent is switched on.
 * rows === null → loading; rows.length === 0 → no rule yet.
 */
export function AccountCard({ rows, onCreate }: { rows: RuleRow[] | null; onCreate: () => void }) {
  if (rows === null) {
    return (
      <div className="account account--skeleton" role="status" aria-label="იტვირთება ანგარიში">
        <Skeleton h={18} w="40%" />
        <Skeleton h={40} w="60%" />
        <Skeleton h={10} />
      </div>
    );
  }

  const row = rows.find((r) => r.key_status === "active") ?? rows[0];
  if (!row) {
    return (
      <div className="account account--empty">
        <div className="account__top">
          <span className="account__label">აგენტის ანგარიში</span>
        </div>
        <div className="account__balance">
          <p className="account__caption" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            ჯერ წესი არ არის. დაწერეთ, რა შეუძლია აგენტს, და ბანკი ამ წესით ამოწმებს ყოველ გადახდას.
          </p>
        </div>
        <div><Button variant="primary" icon={<Plus aria-hidden="true" />} onClick={onCreate}>წესის შექმნა</Button></div>
      </div>
    );
  }

  const active = row.key_status === "active";
  const budget = row.rule.period?.budget_tetri;
  const spent = row.spent_tetri;
  const left = row.remaining.period_tetri;
  const pct = budget ? (spent / budget) * 100 : 0;

  return (
    <div className="account" aria-label="აგენტის ანგარიში">
      <div className="account__top">
        <span className="account__label">აგენტის ანგარიში</span>
        <span className="account__mask">{row.rule.funding.masked}</span>
      </div>

      <div className="account__balance">
        <div className="account__caption">თვეში დარჩა</div>
        <div className="account__amount">{left !== undefined ? lari(left) : "—"}</div>
      </div>

      <div className="account__foot">
        {budget ? (
          <>
            <ProgressBar value={pct} tone={pct > 100 ? "ask" : undefined} label="დახარჯული თვის ბიუჯეტიდან" />
            <div className="account__meta">
              <span>დახარჯულია {lari(spent)}</span>
              <span>ბიუჯეტი {lari(budget)}</span>
            </div>
          </>
        ) : null}
        <div className={`account__status${active ? "" : " is-off"}`} role="status">
          <span className="dot" aria-hidden="true" />
          {active ? "აგენტი აქტიურია" : "გასაღები გაუქმებულია. აგენტი ვეღარ გადაიხდის"}
        </div>
      </div>
    </div>
  );
}
