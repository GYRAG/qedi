import { useCallback, useEffect, useState } from "react";
import { api, type ApprovalRow, type PaymentRow, type RuleRow } from "./api";
import { RulesScreen } from "./screens/Rules";
import { ApproveScreen } from "./screens/Approve";
import { HistoryScreen } from "./screens/History";
import { AgentScreen } from "./screens/Agent";

type Tab = "agent" | "rules" | "approve" | "history";

export function App() {
  const [tab, setTab] = useState<Tab>("rules");
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [r, a, p] = await Promise.all([api.rules(), api.approvals(), api.payments()]);
      setRules(r); setApprovals(a); setPayments(p); setOffline(false);
    } catch { setOffline(true); }
  }, []);

  // Bank events (SSE) trigger a refresh; a slow poll covers a dropped stream.
  useEffect(() => {
    refresh();
    const es = new EventSource("/api/events");
    es.onmessage = () => refresh();
    const t = setInterval(refresh, 5000);
    return () => { es.close(); clearInterval(t); };
  }, [refresh]);

  // A new pending approval pulls the customer to the confirm screen.
  const pendingCount = approvals.length;
  useEffect(() => { if (pendingCount > 0) setTab((t) => (t === "agent" ? t : "approve")); }, [pendingCount]);

  const tabs: [Tab, string, number?][] = [
    ["agent", "აგენტი"], ["rules", "ჩემი წესები"], ["approve", "დადასტურება", pendingCount], ["history", "ოპერაციების ისტორია"],
  ];

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><span className="mark">ქ</span> ქედი <small>აგენტის ანგარიში · სადემო</small></div>
        {offline && <div className="warn">ბანკის სერვისი არ ჩანს (:4000). გაუშვით <code>npm run demo</code>.</div>}
      </header>
      <nav className="tabs">
        {tabs.map(([id, label, n]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            {label}{n ? <span className="badge">{n}</span> : null}
          </button>
        ))}
      </nav>
      <main>
        {tab === "agent" && <AgentScreen rules={rules} approvals={approvals} onChanged={refresh} goApprove={() => setTab("approve")} />}
        {tab === "rules" && <RulesScreen rules={rules} onChanged={refresh} />}
        {tab === "approve" && <ApproveScreen approvals={approvals} onChanged={refresh} />}
        {tab === "history" && <HistoryScreen payments={payments} />}
      </main>
      <footer>სატესტო გარემო: ნამდვილი ფული, ბარათი ან ბანკი არ გამოიყენება.</footer>
    </div>
  );
}
