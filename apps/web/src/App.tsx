import { useCallback, useEffect, useRef, useState, type ComponentType, type SVGProps } from "react";
import { Bot, History as HistoryIcon, ScrollText, ShieldCheck, CircleAlert } from "lucide-react";
import { api, type ApprovalRow, type PaymentRow, type RuleRow } from "./api";
import { Landing } from "./pages/Landing";
import { Logo } from "./components/Logo";
import { AccountCard } from "./components/AccountCard";
import { ToastProvider } from "./components/Toast";
import { RulesScreen } from "./screens/Rules";
import { AgentScreen } from "./screens/Agent";
import { HistoryScreen } from "./screens/History";
import { ApproveSheet } from "./screens/Approve";

type Tab = "agent" | "rules" | "history";

export function App() {
  return (
    <ToastProvider>
      {window.location.pathname.startsWith("/app") ? <CustomerApp /> : <Landing />}
    </ToastProvider>
  );
}

const TITLES: Record<Tab, [string, string]> = {
  agent: ["აგენტი", "დაწერეთ დავალება და აგენტი თქვენი წესის ფარგლებში იყიდის."],
  rules: ["ჩემი წესები", "რა შეუძლია აგენტს, რა ლიმიტით და რა ვადით."],
  history: ["ისტორია", "ყველა გადახდა, მიზეზი და ბანკის ქვითარი."],
};

function CustomerApp() {
  const [tab, setTab] = useState<Tab>("rules");
  const [rules, setRules] = useState<RuleRow[] | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const seen = useRef(new Set<string>());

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

  // A new pending approval opens the sheet once, over whatever screen is open.
  // Closing it (Esc or ×) keeps the request pending; the nav badge brings it back.
  useEffect(() => {
    const fresh = approvals.filter((a) => !seen.current.has(a.id));
    if (fresh.length) {
      fresh.forEach((a) => seen.current.add(a.id));
      setSheetOpen(true);
    }
  }, [approvals]);

  const active = rules?.find((r) => r.key_status === "active");
  const [title, subtitle] = TITLES[tab];

  const tabs: { id: Tab; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
    { id: "agent", label: "აგენტი", icon: Bot },
    { id: "rules", label: "ჩემი წესები", icon: ScrollText },
    { id: "history", label: "ისტორია", icon: HistoryIcon },
  ];

  const approveCount = approvals.length;

  return (
    <div className="app">
      <aside className="side" aria-label="ნავიგაცია">
        <Logo />
        <nav className="side__nav">
          {tabs.slice(0, 2).map((t) => <NavButton key={t.id} t={t} current={tab === t.id && !sheetOpen} onClick={() => setTab(t.id)} />)}
          <button type="button" className="navbtn" aria-current={sheetOpen ? "page" : undefined} onClick={() => setSheetOpen(true)}>
            <ShieldCheck aria-hidden="true" /><span>დადასტურება</span>
            {approveCount > 0 && <span className="count" aria-label={`${approveCount} მოლოდინში`}>{approveCount}</span>}
          </button>
          <NavButton t={tabs[2]} current={tab === "history" && !sheetOpen} onClick={() => setTab("history")} />
        </nav>
        <div className="side__foot">
          <div className={`agent-state ${active?.key_status === "active" ? "on" : ""}`}>
            <span className="dot" aria-hidden="true" />
            {active?.key_status === "active" ? "აგენტს გასაღები აქვს" : "აგენტი გამორთულია"}
          </div>
          <p>სატესტო გარემო. ნამდვილი ფული არ გამოიყენება.</p>
        </div>
      </aside>

      <main className="main" id="main">
        <div className="main__in">
          {offline && (
            <div className="notice notice--no" role="alert">
              <CircleAlert aria-hidden="true" />
              <span className="notice__body">ბანკის სერვისი არ პასუხობს (:4000). გაუშვით <code>npm run demo</code> services/agent-ში.</span>
            </div>
          )}

          <AccountCard rows={rules} onCreate={() => setTab("rules")} />

          <div>
            <h1 style={{ fontSize: "var(--fs-2xl)" }}>{title}</h1>
            <p style={{ color: "var(--ink-2)", fontSize: "var(--fs-sm)", marginTop: 4 }}>{subtitle}</p>
          </div>

          {tab === "agent" && (
            <AgentScreen rules={rules} approvals={approvals} onChanged={refresh} goApprove={() => setSheetOpen(true)} goRules={() => setTab("rules")} />
          )}
          {tab === "rules" && <RulesScreen rules={rules} onChanged={refresh} />}
          {tab === "history" && <HistoryScreen payments={payments} />}
        </div>
      </main>

      <nav className="bottomnav" aria-label="მობილური ნავიგაცია">
        {tabs.slice(0, 2).map((t) => <BottomButton key={t.id} t={t} current={tab === t.id && !sheetOpen} onClick={() => setTab(t.id)} />)}
        <button type="button" aria-current={sheetOpen ? "page" : undefined} onClick={() => setSheetOpen(true)}>
          <ShieldCheck aria-hidden="true" />
          <span>დადასტურება</span>
          {approveCount > 0 && <span className="count" aria-label={`${approveCount} მოლოდინში`}>{approveCount}</span>}
        </button>
        <BottomButton t={tabs[2]} current={tab === "history" && !sheetOpen} onClick={() => setTab("history")} />
      </nav>

      <ApproveSheet open={sheetOpen} onClose={() => setSheetOpen(false)} approval={approvals[0] ?? null} onChanged={refresh} />
    </div>
  );
}

function NavButton({ t, current, onClick }: { t: { label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }; current: boolean; onClick: () => void }) {
  const Icon = t.icon;
  return (
    <button type="button" className="navbtn" aria-current={current ? "page" : undefined} onClick={onClick}>
      <Icon aria-hidden="true" />
      <span>{t.label}</span>
    </button>
  );
}

function BottomButton({ t, current, onClick }: { t: { label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }; current: boolean; onClick: () => void }) {
  const Icon = t.icon;
  return (
    <button type="button" aria-current={current ? "page" : undefined} onClick={onClick}>
      <Icon aria-hidden="true" />
      <span>{t.label}</span>
    </button>
  );
}
