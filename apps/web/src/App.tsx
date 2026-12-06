import { DemoMode } from './components/DemoMode';
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { api, session as sessionStore, type SignedIn } from "./api";
import { AccountButton } from "./components/Account";
import { ThemeSwitch } from "./components/ThemeSwitch";
import { usePasskeyStatus } from "./components/Passkey";
import { Icon, Loading, Shape, useLoad } from "./components/ui";
import { date } from "./format";
import type { IconName, ShapeName } from "./icons";
import { ApprovalScreen } from "./screens/ApprovalScreen";
import { ChatScreen } from "./screens/ChatScreen";
import { HistoryScreen } from "./screens/HistoryScreen";
import { RulesScreen } from "./screens/RulesScreen";
import { SignInScreen } from "./screens/SignInScreen";
import { t } from "./strings";

const TABS = ["rules", "agent", "approvals", "history"] as const;
type Tab = (typeof TABS)[number];

// Each tab's icon sits on its own shape and colour, as in the design system's tab bar.
const TAB_LOOK: Record<Tab, { icon: IconName; shape: ShapeName; color: string }> = {
  rules: { icon: "tune", shape: "arch", color: "var(--q-lime)" },
  agent: { icon: "send", shape: "petal", color: "var(--q-positive-bg)" },
  approvals: { icon: "bag", shape: "stamp", color: "var(--q-peach)" },
  history: { icon: "list", shape: "ticket", color: "var(--q-lilac)" },
};

const POLL_MS = 4_000;

// "#history/pay_…" opens that payment in History (the agent chat links to it).
const route = (): { tab: Tab; param?: string } => {
  const [name = "", param] = window.location.hash.slice(1).split("/");
  const tab = (TABS as readonly string[]).includes(name) ? (name as Tab) : "rules";
  return { tab, param: param ? decodeURIComponent(param) : undefined };
};

/** The customer app, behind sign-in (prototype): the bank's session decides which screen shows. */
export function App() {
  const state = useSyncExternalStore(sessionStore.subscribe, sessionStore.get);
  useEffect(() => {
    void sessionStore.refresh();
  }, []);
  if (state.status === "loading") return <div className="app q-surface"><main className="wrap"><Loading /></main></div>;
  if (state.status === "signed-out") return <SignInScreen notice={state.notice} />;
  return <CustomerApp session={state.session} />;
}

function CustomerApp({ session }: { session: SignedIn }) {
  const [{ tab, param }, setRoute] = useState(route);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // Poll so a new approval request or a payment update shows up without a reload.
  // TODO(bank): switch to a server-sent events stream if the bank offers one for customers.
  useEffect(() => {
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onHash = () => {
      setRoute(route());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const passkey = usePasskeyStatus();
  const { data: approvals } = useLoad(() => api.listApprovals(), tick);
  const waiting = approvals?.length ?? 0;

  const link = (name: Tab, mobile: boolean) => (
    <a
      key={name}
      href={`#${name}`}
      aria-current={name === tab ? "page" : undefined}
      style={mobile ? ({ "--tab": TAB_LOOK[name].color } as CSSProperties) : undefined}
    >
      {mobile && (
        <span className="tab-art">
          <Shape shape={TAB_LOOK[name].shape} />
          <Icon name={TAB_LOOK[name].icon} />
        </span>
      )}
      <span>{t.tabs[name]}</span>
      {name === "approvals" && waiting > 0 && <span className="count">{waiting}</span>}
    </a>
  );

  return (
    <div className="app q-surface customer-app" data-screen={tab}>
      <div className="qedi-margin-art" aria-hidden="true">
        <img className="qedi-margin-fold" src="/art/qedi/margin-fold.svg" alt="" />
        <img className="qedi-margin-contour" src="/art/qedi/margin-contour.svg" alt="" />
      </div>
      <header className="top">
        <div className="wrap top-row">
          <span className="brand">
            {t.brand}
            <i>.</i>
          </span>
          <nav className="nav" aria-label={t.navLabel}>
            {TABS.map((name) => link(name, false))}
          </nav>
          <span className="who">
            {/* The passkey claim shows only once this browser has a passkey; the demo and the fallback say what they are. */}
            {passkey === "ready" && (
              <span className="safe">
                <Icon name="shield" size="sm" />
                {t.passkey.protected}
              </span>
            )}
            <ThemeSwitch />
            <AccountButton session={session} />
          </span>
        </div>
      </header>

      <main className="wrap">
        <DemoMode />
        <div className="pagehead">
          <h1>{t.titles[tab]}</h1>
          <span className="today">{date(new Date().toISOString())}</span>
        </div>
        {api.mode === "mock" && <p className="mock-note">{t.mockBanner}</p>}

        {tab === "rules" && <RulesScreen tick={tick} onChange={refresh} />}
        {tab === "agent" && <ChatScreen tick={tick} onChange={refresh} />}
        {tab === "approvals" && <ApprovalScreen tick={tick} onChange={refresh} />}
        {tab === "history" && <HistoryScreen tick={tick} onChange={refresh} focus={param} />}
      </main>

      <nav className="mnav" aria-label={t.navLabel}>
        {TABS.map((name) => link(name, true))}
      </nav>
    </div>
  );
}
