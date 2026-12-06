import { useState } from "react";
import { CUSTOMER_ID } from "@qedi/shared";
import { api, session as sessionStore, type SignedIn } from "../api";
import { addPasskeyProblem, needsReauth, signInProblem } from "../session";
import { t } from "../strings";
import type { Tone } from "../view";
import { Button, Dialog, Facts, Notice } from "./ui";

/** The account button in the header: who is signed in, the account's passkeys, and sign-out (prototype). */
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
      else setMessage({ tone: "attention", text: addPasskeyProblem(err), retry: add });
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
          { label: t.account.passkeys, value: t.account.passkeyCount(session.passkeys) },
        ]}
      />

      {reauth ? (
        <div className="account-step q-rise" role="group" aria-labelledby="reauth-title">
          <h3 id="reauth-title">{t.account.reauthTitle}</h3>
          <p className="q-hint">{t.account.reauthNote}</p>
          <div className="row-actions">
            {session.passkeys > 0 && (
              <Button tone="action" icon="lock" busy={busy === "passkey"} disabled={!!busy} onClick={() => confirmItsYou("passkey")}>
                {t.account.reauthPasskey}
              </Button>
            )}
            <Button tone="quiet" busy={busy === "demo"} disabled={!!busy} onClick={() => confirmItsYou("demo")}>
              {t.account.reauthDemo}
            </Button>
            <Button tone="quiet" disabled={!!busy} onClick={() => setReauth(false)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div className="account-step">
          <p className="q-hint">{t.account.addNote}</p>
          <div className="row-actions">
            <Button tone="action" icon="lock" busy={busy === "add"} disabled={!!busy} onClick={add}>
              {t.account.add}
            </Button>
          </div>
        </div>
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

      <div className="account-foot">
        <Button tone="quiet" busy={busy === "out"} disabled={!!busy} onClick={signOut}>
          {t.account.signOut}
        </Button>
      </div>
    </div>
  );
}
