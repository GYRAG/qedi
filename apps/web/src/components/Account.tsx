import { useState } from "react";
import { CUSTOMER_ID } from "@qedi/shared";
import { api, session as sessionStore, type SignedIn } from "../api";
import { addPasskeyProblem, addRetryHelps, needsReauth, passkeysOff, signInProblem } from "../session";
import { t } from "../strings";
import type { Tone } from "../view";
import { useDemoInfo } from "./DemoMode";
import { RingPiece } from "./FoldedRing";
import { Button, Dialog, Facts, Icon, Notice } from "./ui";

/** "My profile" in the header: who is signed in, the sign-in methods with the passkey controls, and sign-out (prototype). */
export function AccountButton({ session }: { session: SignedIn }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button tone="quiet" className="account-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t.account.menu}
      </Button>
      {open && (
        <Dialog title={t.account.heading} onClose={() => setOpen(false)}>
          {() => <AccountPanel session={session} />}
        </Dialog>
      )}
    </>
  );
}

type Message = { tone: Tone; text: string; retry?: () => void };

function AccountPanel({ session }: { session: SignedIn }) {
  const [reauth, setReauth] = useState(false);
  const [busy, setBusy] = useState<"add" | "passkey" | "demo" | "out" | undefined>(undefined);
  const [message, setMessage] = useState<Message | undefined>(undefined);
  // With the labelled demo button (`--demo-confirmation`) the bank's passkey routes are off: say so, offer nothing.
  const [off, setOff] = useState(false);
  const passkeysOffHere = useDemoInfo()?.confirmation === "demo-button" || off;

  async function add() {
    setBusy("add");
    setMessage(undefined);
    try {
      await api.addPasskey();
      sessionStore.apply(await api.session());
      setReauth(false);
      setMessage({ tone: "positive", text: t.account.added });
    } catch (err) {
      if (needsReauth(err)) setReauth(true);
      else if (passkeysOff(err)) setOff(true);
      else setMessage({ tone: "attention", text: addPasskeyProblem(err), retry: addRetryHelps(err) ? add : undefined });
    } finally {
      setBusy(undefined);
    }
  }

  // Signs in again (a fresh session), then goes straight on to add the passkey.
  async function confirmItsYou(way: "passkey" | "demo") {
    setBusy(way);
    setMessage(undefined);
    try {
      sessionStore.apply(way === "passkey" ? await api.signInWithPasskey() : await api.signInDemo());
    } catch (err) {
      setMessage({ tone: "attention", text: signInProblem(err), retry: () => confirmItsYou(way) });
      setBusy(undefined);
      return;
    }
    // Signed in again: this step is done, whatever the addition says next.
    setReauth(false);
    await add();
  }

  async function signOut() {
    setBusy("out");
    try {
      await api.signOut();
    } finally {
      sessionStore.apply({ signed_in: false });
    }
  }

  return (
    <div className="account">
      <Facts
        rows={[
          { label: t.account.customer, value: session.customer_id === CUSTOMER_ID ? t.account.demoCustomer : session.customer_id },
          { label: t.account.signedInWith, value: t.account.method[session.method] },
        ]}
      />

      <section className="account-methods" aria-labelledby="methods-title">
        <h3 id="methods-title">{t.account.methodsHeading}</h3>

        <div className="account-method">
          <span className="line-icon">
            <Icon name="lock" />
          </span>
          <b>{t.account.methodPasskey}</b>
          <small>{t.account.passkeyCount(session.passkeys)}</small>
          <div className="account-method-body">
            {passkeysOffHere ? (
              <p className="q-hint">{t.account.offAdd}</p>
            ) : reauth ? (
              <div className="account-step q-rise" role="group" aria-labelledby="reauth-title">
                <h4 id="reauth-title">{t.account.reauthTitle}</h4>
                <p className="q-hint">{session.passkeys > 0 ? t.account.reauthPasskeyNote : t.account.reauthNote}</p>
                <div className="row-actions">
                  {session.passkeys > 0 && (
                    <Button tone="action" icon="lock" busy={busy === "passkey"} disabled={!!busy} onClick={() => confirmItsYou("passkey")}>
                      {t.account.reauthPasskey}
                    </Button>
                  )}
                  {session.passkeys === 0 && (
                    <Button tone="quiet" busy={busy === "demo"} disabled={!!busy} onClick={() => confirmItsYou("demo")}>
                      {t.account.reauthDemo}
                    </Button>
                  )}
                  <Button tone="quiet" disabled={!!busy} onClick={() => setReauth(false)}>
                    {t.cancel}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <p className="q-hint">{t.account.addNote}</p>
                <div className="row-actions">
                  <Button tone="action" icon="plus" busy={busy === "add"} disabled={!!busy} onClick={add}>
                    {t.account.add}
                  </Button>
                </div>
              </>
            )}

            {message && (
              <Notice tone={message.tone} icon={message.tone === "positive" ? "check" : "ask"}>
                {message.text}
                {message.retry && (
                  <div className="row-actions">
                    <Button tone="quiet" icon="return" disabled={!!busy} onClick={message.retry}>
                      {t.account.retry}
                    </Button>
                  </div>
                )}
              </Notice>
            )}
          </div>
        </div>

        <div className="account-method">
          <span className="line-icon">
            <Icon name="key" />
          </span>
          <b>{t.account.methodDemo}</b>
          <small>{t.account.methodDemoNote}</small>
        </div>
      </section>

      <div className="account-foot">
        <Button tone="quiet" busy={busy === "out"} disabled={!!busy} onClick={signOut}>
          {t.account.signOut}
        </Button>
        <RingPiece piece="profileRibbon" className="account-ribbon" />
      </div>
    </div>
  );
}
