import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useState } from "react";
import { api, session } from "../api";
import { useDemoInfo } from "../components/DemoMode";
import { FoldedRing, RingPiece } from "../components/FoldedRing";
import { ThemeSwitch } from "../components/ThemeSwitch";
import { Button, Notice } from "../components/ui";
import { signInProblem } from "../session";
import { t } from "../strings";

type Way = "passkey" | "demo";

/**
 * Sign-in (prototype). The folded ring on cobalt carries the promise; both ways in sit together beside it:
 * the demo for a first-time visitor, the passkey for someone coming back. A failed passkey prompt says so
 * next to the passkey button and offers a retry, and the demo stays one press away. When the bank runs with the
 * labelled demo button (`--demo-confirmation`), its passkey routes are off, so the passkey way says so instead.
 */
export function SignInScreen({ notice }: { notice?: string }) {
  const [busy, setBusy] = useState<Way | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const supported = api.mode === "mock" || browserSupportsWebAuthn();
  const off = useDemoInfo()?.confirmation === "demo-button" || problem === t.account.offSignIn;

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
    <div className="app q-surface signin-page">
      <header className="top">
        <div className="wrap top-row">
          <span className="brand">
            {t.brand}
            <i>.</i>
          </span>
          <span className="who">
            <ThemeSwitch />
          </span>
        </div>
      </header>

      <main className="wrap signin">
        {/* Three depths of the same ring: a long arc behind the block, the whole ring in it, a ribbon crossing its edge. */}
        <div className="signin-stage">
          <RingPiece piece="signinArc" className="signin-arc" />
          <section className="signin-hero" aria-labelledby="signin-headline">
            <h1 id="signin-headline">
              {t.account.headline.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </h1>
            <p className="signin-lead">{t.account.signInLead}</p>
            <div className="signin-figure">
              <FoldedRing turn={0} still />
            </div>
          </section>
          <RingPiece piece="signinRibbon" className="signin-ribbon" />
        </div>

        <section className="signin-card" aria-labelledby="signin-title">
          <h2 id="signin-title">{t.account.signInTitle}</h2>

          {notice && !problem && (
            <Notice tone="neutral" icon="clock">
              {notice}
            </Notice>
          )}

          <div className="signin-way">
            <p className="signin-ask">{t.account.firstTime}</p>
            <Button tone="action" icon="arrow" busy={busy === "demo"} disabled={!!busy} onClick={() => signIn("demo")}>
              {t.account.withDemo}
            </Button>
            <p className="q-hint">{t.account.demoNote}</p>
          </div>

          <div className="signin-way">
            <p className="signin-ask">{t.account.returning}</p>
            {off ? (
              <p className="q-hint">{t.account.offSignIn}</p>
            ) : (
              <Button tone="ink" icon="lock" busy={busy === "passkey"} disabled={!!busy || !supported} onClick={() => signIn("passkey")}>
                {t.account.withPasskey}
              </Button>
            )}
            {off ? null : problem ? (
              <Notice tone="attention" icon="ask">
                {problem}
                {problem === t.account.cancelled && <p>{t.account.cancelledHint}</p>}
                <div className="row-actions">
                  <Button tone="quiet" icon="return" disabled={!!busy || !supported} onClick={() => signIn("passkey")}>
                    {t.account.retry}
                  </Button>
                </div>
              </Notice>
            ) : (
              <p className="q-hint">{supported ? t.account.passkeyNote : t.account.unsupported}</p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
