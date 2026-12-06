import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useState } from "react";
import { api, session } from "../api";
import { Button, Notice } from "../components/ui";
import { signInProblem } from "../session";
import { t } from "../strings";

type Way = "passkey" | "demo";

/** Sign-in (prototype). The passkey comes first; the demo sign-in stays as the existing way in. */
export function SignInScreen({ notice }: { notice?: string }) {
  const [busy, setBusy] = useState<Way | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const supported = api.mode === "mock" || browserSupportsWebAuthn();

  const signIn = async (way: Way) => {
    setBusy(way);
    setProblem(undefined);
    try {
      session.apply(way === "passkey" ? await api.signInWithPasskey() : await api.signInDemo());
    } catch (err) {
      setProblem(signInProblem(err));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="app q-surface">
      <header className="top">
        <div className="wrap top-row">
          <span className="brand">
            {t.brand}
            <i>.</i>
          </span>
        </div>
      </header>

      <main className="wrap signin">
        <section className="signin-card" aria-labelledby="signin-title">
          <h1 id="signin-title">{t.account.signInTitle}</h1>
          <p className="signin-lead">{t.account.signInLead}</p>

          {notice && !problem && (
            <Notice tone="neutral" icon="clock">
              {notice}
            </Notice>
          )}
          {problem && (
            <Notice tone="attention" icon="ask">
              {problem}
              {problem === t.account.cancelled && <p>{t.account.cancelledHint}</p>}
              <div className="row-actions">
                <Button tone="quiet" icon="return" disabled={!!busy || !supported} onClick={() => signIn("passkey")}>
                  {t.account.retry}
                </Button>
              </div>
            </Notice>
          )}

          <div className="signin-actions">
            <Button tone="action" icon="lock" busy={busy === "passkey"} disabled={!!busy || !supported} onClick={() => signIn("passkey")}>
              {t.account.withPasskey}
            </Button>
            <Button tone="quiet" busy={busy === "demo"} disabled={!!busy} onClick={() => signIn("demo")}>
              {t.account.withDemo}
            </Button>
          </div>

          <p className="q-hint">{supported ? t.account.passkeyNote : t.account.unsupported}</p>
          <p className="q-hint">{t.account.demoNote}</p>
        </section>
      </main>
    </div>
  );
}
