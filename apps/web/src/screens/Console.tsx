import { useEffect, useState } from "react";
import type { AuditEvent } from "@qedi/shared";
import { api, ApiError, type PaymentView, type Rail } from "../api";
import { Button, Chip, Confirm, ErrorText, Loading, Notice, Status, Unavailable, useAction, useLoad } from "../components/ui";
import { addEvent, consoleReason, consoleStatus, eventView, flaggedShops } from "../consoleView";
import { dateTime, gel, time } from "../format";
import { consoleText as c, shopName, t } from "../strings";
import { useDemoInfo } from "../components/DemoMode";
import { demoText } from "../strings";

const railLabel = (rail: Rail) => (rail === "TBC" ? "TBC" : c.simulator);
const shortId = (id: string) => `…${id.slice(-6)}`;
const sameDay = (at: string) => new Date(at).toDateString() === new Date().toDateString();
// The status chip already says these two, so the reason line leaves them out.
const SAID_BY_STATUS: ReadonlySet<string> = new Set(["CUSTOMER_DECLINED", "PAYMENT_DECLINED"]);

/** The bank console (/console): the live audit feed, payments, and the few things an analyst settles by hand. */
export function Console() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [connected, setConnected] = useState<boolean | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);

  useEffect(
    () =>
      api.watchEvents(
        (event) => {
          setEvents((list) => addEvent(list, event));
          // A payment moved: reload the payment list so its state and the unknown queue follow the feed.
          if (event.kind.startsWith("payment.") || event.kind.startsWith("approval.")) setTick((n) => n + 1);
        },
        setConnected,
      ),
    [],
  );

  const payments = useLoad(() => api.listPayments(), tick);
  const unknown = payments.data?.filter((p) => p.state === "unknown") ?? [];
  const flagged = flaggedShops(events);

  return (
    <div className="app q-surface console">
      <header className="top">
        <div className="wrap top-row">
          <span className="brand">
            {t.brand}
            <i>.</i>
          </span>
          <span className="console-title">{c.title}</span>
          <span className="who">
            {api.mode === "mock" && <span className="q-status">{t.demo}</span>}
            {connected !== undefined && (
              <span className="q-status" data-tone={connected ? "positive" : "attention"}>
                {connected ? c.live : c.offline}
              </span>
            )}
            <a href="/" className="console-back">
              {c.customerApp}
            </a>
          </span>
        </div>
      </header>

      <main className="wrap console-main">
        {api.mode === "mock" && <p className="mock-note">{t.mockBanner}</p>}

        <section className="console-attention" aria-labelledby="attention-h">
          <h2 id="attention-h">{c.attention.heading}</h2>
          {payments.data && unknown.length === 0 && flagged.length === 0 && <p className="q-hint">{c.attention.none}</p>}

          {unknown.length > 0 && (
            <div className="console-block">
              <h3>{c.unknown.heading}</h3>
              <p className="q-hint">{c.unknown.note}</p>
              {unknown.map((p) => (
                <Reconcile key={p.id} payment={p} onDone={refresh} />
              ))}
            </div>
          )}

          {flagged.length > 0 && (
            <div className="console-block">
              <h3>{c.flagged.heading}</h3>
              <p className="q-hint">{c.flagged.note}</p>
              <ul className="console-flagged">
                {flagged.map((shop) => (
                  <FlaggedShop key={shop.shop_id} shop={shop} />
                ))}
              </ul>
              <p className="q-hint console-fine">{c.flagged.fromFeed}</p>
            </div>
          )}
        </section>

        <div className="console-cols">
          <section aria-labelledby="feed-h">
            <h2 id="feed-h">{c.feed.heading}</h2>
            {events.length === 0 ? (
              connected === undefined ? <Loading /> : <p className="q-hint">{c.feed.empty}</p>
            ) : (
              <ol className="console-feed">
                {[...events].reverse().map((e) => (
                  <Event key={e.id} event={e} />
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="payments-h">
            <h2 id="payments-h">{c.payments.heading}</h2>
            {!payments.data ? (
              payments.error ? <ErrorText error={payments.error} /> : <Loading />
            ) : payments.data.length === 0 ? (
              <p className="q-hint">{c.payments.empty}</p>
            ) : (
              <ul className="console-payments">
                {payments.data.map((p) => (
                  <Payment key={p.id} payment={p} />
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="console-later" aria-labelledby="later-h">
          <h2 id="later-h">{c.later.heading}</h2>
          <ul>
            {[c.later.disputes, c.later.scorecard, c.later.seal].map((name) => (
              <li key={name}>
                <b>{name}</b>
                <Unavailable />
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}

function Event({ event: e }: { event: AuditEvent }) {
  const view = eventView(e);
  return (
    <li className="console-event" data-tone={view.tone}>
      <time dateTime={e.at}>{sameDay(e.at) ? time(e.at) : dateTime(e.at)}</time>
      <div>
        <p className="console-event-title">
          <b>{view.title}</b>
          {view.rail && <Chip>{view.rail}</Chip>}
        </p>
        {(view.facts.length > 0 || view.reasons.length > 0) && (
          <p className="console-event-facts">{[...view.facts, ...view.reasons].join(" · ")}</p>
        )}
        <p className="mono console-id">{e.subject_id}</p>
      </div>
    </li>
  );
}

function Payment({ payment: p }: { payment: PaymentView }) {
  return (
    <li className="console-payment">
      <div>
        <p>
          <b>{p.shop_id ? shopName(p.shop_id) : "—"}</b>
        </p>
        <p className="q-hint">
          {dateTime(p.created_at)} · <span className="mono console-id">{shortId(p.id)}</span>
        </p>
        {p.reasons.some((r) => !SAID_BY_STATUS.has(r)) && (
          <p className="console-reasons">{p.reasons.filter((r) => !SAID_BY_STATUS.has(r)).map(consoleReason).join(", ")}</p>
        )}
      </div>
      <div className="console-payment-side">
        <b className="console-amount">{gel(p.amount_tetri)}</b>
        <span className="console-chips">
          <Status status={consoleStatus(p)} />
          {/* Every payment says which rail ran it (demo rule). */}
          <Chip>{railLabel(p.rail)}</Chip>
        </span>
      </div>
    </li>
  );
}

/** An analyst settles a payment whose TBC answer was lost. The bank checks TBC's own record before it accepts. */
function Reconcile({ payment: p, onDone }: { payment: PaymentView; onDone: () => void }) {
  const demo = useDemoInfo();
  const [outcome, setOutcome] = useState<"held" | "declined">("held");
  const [payId, setPayId] = useState(p.tbc_pay_id ?? "");
  const action = useAction();
  const id = payId.trim();
  const needsId = !id;

  const submit = () =>
    action.run(async () => {
      if (!id) throw new Error(demoText.referenceRequired);
      try {
        await api.reconcile(p.id, { outcome, ...(id ? { tbc_pay_id: id } : {}) });
      } catch (err) {
        // The bank's own words stay next to ours: for a mismatch they say what TBC's record shows.
        const ours = err instanceof ApiError ? c.errors[err.code] : undefined;
        if (err instanceof ApiError && err.code === "ILLEGAL_TRANSITION") onDone();
        if (ours) throw new Error(`${ours} ${err instanceof Error ? `(${err.message})` : ""}`.trim());
        throw err;
      }
      onDone();
    });

  return (
    <form
      className="console-reconcile"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="console-reconcile-head">
        <b>{p.shop_id ? shopName(p.shop_id) : "—"}</b>
        <span className="console-amount">{gel(p.amount_tetri)}</span>
        <Chip>{railLabel(p.rail)}</Chip>
        <span className="mono console-id">{p.id}</span>
      </p>
      <fieldset>
        <legend>{c.unknown.outcome}</legend>
        {(["held", "declined"] as const).map((o) => (
          <label key={o} className="console-radio">
            <input type="radio" name={`outcome-${p.id}`} checked={outcome === o} onChange={() => setOutcome(o)} />
            {c.unknown[o]}
          </label>
        ))}
      </fieldset>
      <label className="q-field">
        <span>{c.unknown.payId}</span>
        <input className="q-input mono" value={payId} onChange={(e) => setPayId(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <p className="q-hint">{c.unknown.payIdHint}</p>
      {demo?.simulator && <Button tone="quiet" onClick={()=>void action.run(async()=>{
        const r=await fetch(`/api/demo/payments/${encodeURIComponent(p.id)}/evidence`);
        if(!r.ok) throw new Error(demoText.referenceRequired);
        const record=await r.json();
        if(record.payment_id!==p.id || record.amount_tetri!==p.amount_tetri || record.currency!=='GEL') throw new Error(demoText.referenceRequired);
        setPayId(record.tbc_pay_id);
      })}>{demoText.findReference}</Button>}
      {!id && (
        <Notice tone="attention" icon="alert">
          {demoText.referenceRequired}
        </Notice>
      )}
      <div>
        <Button tone="action" type="submit" busy={action.busy} disabled={needsId}>
          {c.unknown.submit}
        </Button>
      </div>
      <ErrorText error={action.error} />
    </form>
  );
}

function FlaggedShop({ shop }: { shop: { shop_id: string; at: string; reason?: string } }) {
  const action = useAction();
  return (
    <li>
      <div>
        <b>{shopName(shop.shop_id)}</b>
        <p className="q-hint">
          {dateTime(shop.at)}
          {shop.reason && ` · ${shop.reason}`}
        </p>
      </div>
      <Confirm
        trigger={c.flagged.unflag}
        warning={c.flagged.confirm}
        confirmLabel={c.flagged.unflag}
        busy={action.busy}
        onConfirm={() => void action.run(() => api.unflagShop(shop.shop_id))}
      />
      <ErrorText error={action.error} />
    </li>
  );
}
