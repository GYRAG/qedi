import { useEffect, useState } from "react";
import type { AuditEvent } from "@qedi/shared";
import { api, ApiError, type DisputeView, type PaymentView, type Rail, type ShopView } from "../api";
import { SealCheck } from "../components/Seal";
import { Button, Chip, Confirm, ErrorText, Loading, Notice, Status, useAction, useLoad } from "../components/ui";
import { addEvent, consoleReason, consoleStatus, eventView, flagReasonText, refundsOnConfirm, splitDisputes } from "../consoleView";
import { dateTime, gel, time } from "../format";
import { consoleText as c, disputeText, shopName, t } from "../strings";
import { useDemoInfo } from "../components/DemoMode";
import { demoText } from "../strings";

const railLabel = (rail: Rail) => (rail === "TBC" ? "TBC" : c.simulator);
const shortId = (id: string) => `…${id.slice(-6)}`;
const sameDay = (at: string) => new Date(at).toDateString() === new Date().toDateString();
// The status chip already says these two, so the reason line leaves them out.
const SAID_BY_STATUS: ReadonlySet<string> = new Set(["CUSTOMER_DECLINED", "PAYMENT_DECLINED"]);
// The console's Georgian for a bank error, with the bank's own words kept next to it.
const explained = (err: unknown): unknown => {
  const ours = err instanceof ApiError ? c.errors[err.code] : undefined;
  return ours ? new Error(`${ours} (${(err as Error).message})`) : err;
};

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
          // Something the lists show changed: reload them so payments, disputes and flags follow the feed.
          if (/^(payment|approval|dispute|filter|shop)\./.test(event.kind)) setTick((n) => n + 1);
        },
        setConnected,
      ),
    [],
  );

  const payments = useLoad(() => api.listPayments(), tick);
  const disputes = useLoad(() => api.listDisputes(), tick);
  const shops = useLoad(() => api.listShops(), tick);
  const unknown = payments.data?.filter((p) => p.state === "unknown") ?? [];
  const flagged = shops.data?.filter((s) => s.flagged) ?? [];
  const { open, closed } = splitDisputes(disputes.data ?? []);
  const paymentOf = (id: string) => payments.data?.find((p) => p.id === id);
  const loaded = payments.data && disputes.data && shops.data;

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
          {loaded && unknown.length === 0 && open.length === 0 && flagged.length === 0 && <p className="q-hint">{c.attention.none}</p>}
          <ErrorText error={disputes.error ?? shops.error} />

          {unknown.length > 0 && (
            <div className="console-block">
              <h3>{c.unknown.heading}</h3>
              <p className="q-hint">{c.unknown.note}</p>
              {unknown.map((p) => (
                <Reconcile key={p.id} payment={p} onDone={refresh} />
              ))}
            </div>
          )}

          {open.length > 0 && (
            <div className="console-block">
              <h3>{c.disputes.heading}</h3>
              <p className="q-hint">{c.disputes.note}</p>
              {open.map((d) => (
                <Dispute key={d.id} dispute={d} payment={paymentOf(d.payment_id)} onDone={refresh} />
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

        {closed.length > 0 && (
          <details className="q-disclosure console-closed">
            <summary>{c.disputes.closed(closed.length)}</summary>
            {closed.map((d) => (
              <Dispute key={d.id} dispute={d} payment={paymentOf(d.payment_id)} onDone={refresh} />
            ))}
          </details>
        )}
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
  const last = [...p.receipts].sort((a, b) => a.payload.seq - b.payload.seq).at(-1)?.payload;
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
          {p.dispute && (
            <Chip tone={p.dispute.status === "recommended" ? "attention" : "neutral"} icon="flag">
              {c.disputes.chip[p.dispute.status]}
            </Chip>
          )}
        </span>
      </div>
      {last && (
        <details className="console-seal">
          <summary>{c.seal.open}</summary>
          <SealCheck key={last.id} receiptId={last.id} seq={last.seq} />
        </details>
      )}
    </li>
  );
}

/** One dispute: the customer's words, the table's recommendation and its evidence; open ones wait for the analyst's answer. */
function Dispute({ dispute: d, payment: p, onDone }: { dispute: DisputeView; payment?: PaymentView; onDone: () => void }) {
  const action = useAction();
  const answer = (confirm: boolean) =>
    action.run(async () => {
      try {
        await api.confirmDispute(d.id, confirm);
      } catch (err) {
        if (err instanceof ApiError && err.code === "DISPUTE_CLOSED") onDone();
        throw explained(err);
      }
      onDone();
    });
  const amount = p ? gel(p.amount_tetri) : "";
  const refundOutcome = refundsOnConfirm(d.outcome);
  const willReturnFunds = refundOutcome && (p?.state === "held" || p?.state === "captured");

  return (
    <article className="console-dispute">
      <p className="console-reconcile-head">
        <b>{p?.shop_id ? shopName(p.shop_id) : "—"}</b>
        {p && <span className="console-amount">{amount}</span>}
        {p && <Status status={consoleStatus(p)} />}
        <span className="q-hint">{dateTime(d.created_at)}</span>
        <span className="mono console-id">{d.payment_id}</span>
      </p>
      <div>
        <h4>{c.disputes.customerSays}</h4>
        {/* Untrusted text: React renders it as text, never as markup. */}
        <blockquote className="console-quote">{d.text}</blockquote>
      </div>
      <div>
        <h4>
          {c.disputes.recommendation}: {disputeText.outcome[d.outcome]}
          {d.status !== "recommended" && <> · {disputeText.status[d.status]}</>}
        </h4>
        <p>{d.reasoning}</p>
      </div>
      <p className="q-hint">
        {c.disputes.evidence}: <span className="mono console-evidence">{d.evidence.join(", ")}</span>
      </p>
      {d.status === "recommended" && (
        <div className="row-actions">
          {refundOutcome && !p ? (
            <p className="q-hint">{c.disputes.paymentUnavailable}</p>
          ) : (
            <Confirm
              trigger={c.disputes.confirm}
              warning={willReturnFunds ? c.disputes.confirmRefund(amount) : c.disputes.confirmNoMoney}
              confirmLabel={c.disputes.confirm}
              busy={action.busy}
              onConfirm={() => void answer(true)}
            />
          )}
          <Confirm
            trigger={c.disputes.reject}
            warning={c.disputes.rejectWarning}
            confirmLabel={c.disputes.reject}
            busy={action.busy}
            onConfirm={() => void answer(false)}
          />
        </div>
      )}
      <ErrorText error={action.error} />
    </article>
  );
}

/** An analyst settles a payment whose TBC answer was lost. The bank checks TBC's own record before it accepts. */
function Reconcile({ payment: p, onDone }: { payment: PaymentView; onDone: () => void }) {
  const demo = useDemoInfo();
  const [outcome, setOutcome] = useState<"held" | "declined">("held");
  const [payId, setPayId] = useState(p.tbc_pay_id ?? "");
  const action = useAction();
  // Both outcomes need TBC's record (#32): without one the payment stays unknown and keeps its reservation.
  const id = payId.trim();

  const submit = () =>
    action.run(async () => {
      if (!id) throw new Error(demoText.referenceRequired);
      try {
        await api.reconcile(p.id, { outcome, tbc_pay_id: id });
      } catch (err) {
        // The bank's own words stay next to ours: for a mismatch they say what TBC's record shows.
        if (err instanceof ApiError && err.code === "ILLEGAL_TRANSITION") onDone();
        throw explained(err);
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
        <input
          className="q-input mono"
          value={payId}
          onChange={(e) => setPayId(e.target.value)}
          required
          autoComplete="off"
          spellCheck={false}
        />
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
        <Button tone="action" type="submit" busy={action.busy} disabled={!id}>
          {c.unknown.submit}
        </Button>
      </div>
      <ErrorText error={action.error} />
    </form>
  );
}

function FlaggedShop({ shop }: { shop: ShopView }) {
  const action = useAction();
  return (
    <li>
      <div>
        <b>{shopName(shop.shop_id)}</b>
        {shop.flagged && (
          <p className="q-hint">
            {dateTime(shop.flagged.at)} · {flagReasonText(shop.flagged.reason)}
          </p>
        )}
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
