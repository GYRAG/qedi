import { useEffect, useState } from "react";
import { api, type PaymentView } from "../api";
import { ErrorText, Glyph, Loading, Status, Empty, useLoad } from "../components/ui";
import { dateTime, gelExact } from "../format";
import { shopName, t } from "../strings";
import { glyphFor, isVoid, itemCount, OPEN_STATES, paymentStatus } from "../view";
import { PaymentDetail } from "./PaymentDetail";

type Filter = "all" | "attention";

type Entry = { kind: "payment"; at: string; payment: PaymentView } | { kind: "key_revoked"; at: string };

export function HistoryScreen({ tick, onChange, focus }: { tick: number; onChange: () => void; focus?: string }) {
  const { data, error } = useLoad(() => Promise.all([api.listPayments(), api.listRules()]), tick);
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | undefined>(focus);
  useEffect(() => setOpenId(focus), [focus]);
  const close = () => {
    setOpenId(undefined);
    // Closing a payment opened by a link leaves the plain History address, so going back doesn't reopen it.
    if (focus) window.history.replaceState(null, "", "#history");
  };

  if (!data) return error ? <ErrorText error={error} /> : <Loading />;
  const [payments, rules] = data;

  const entries: Entry[] = payments.map((payment) => ({ kind: "payment", at: payment.created_at, payment }));
  const revokedAt = rules[0]?.key?.revoked_at;
  if (revokedAt) entries.push({ kind: "key_revoked", at: revokedAt });
  entries.sort((a, b) => b.at.localeCompare(a.at));

  const isOpen = (e: Entry) => e.kind === "payment" && OPEN_STATES.has(e.payment.state);
  const attention = entries.filter(isOpen);
  const earlier = entries.filter((e) => !isOpen(e));
  const groups =
    filter === "attention"
      ? [{ title: t.history.groups.attention, entries: attention }]
      : [
          { title: t.history.groups.attention, entries: attention },
          { title: t.history.groups.earlier, entries: earlier },
        ];
  const open = payments.find((p) => p.id === openId);

  return (
    <div className="narrow history-screen">
      <div className="filters" role="group">
        {(["all", "attention"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>
            {t.history.filters[name]}
            {name === "attention" && attention.length > 0 && <span className="count">{attention.length}</span>}
          </button>
        ))}
      </div>

      {entries.length === 0 && (
        <Empty shape="ticket" color="var(--q-lilac)">
          {t.history.none}
        </Empty>
      )}

      {groups.map(
        (group) =>
          group.entries.length > 0 && (
            <section key={group.title} className="group">
              <h2>{group.title}</h2>
              <ul className="rows">
                {group.entries.map((entry) =>
                  entry.kind === "key_revoked" ? (
                    <li key="key_revoked" className="prow event">
                      <Glyph icon="key" shape="pebble" color="var(--q-neutral-bg)" />
                      <span className="names">
                        <b>{t.history.keyRevoked}</b>
                        <small>{dateTime(entry.at)}</small>
                      </span>
                    </li>
                  ) : (
                    <li key={entry.payment.id}>
                      <PaymentRow payment={entry.payment} onOpen={() => setOpenId(entry.payment.id)} />
                    </li>
                  ),
                )}
              </ul>
            </section>
          ),
      )}

      {open && <PaymentDetail payment={open} onChange={onChange} onClose={close} />}
      <ErrorText error={error} />
    </div>
  );
}

/** One payment in a list: merchant, when, how many items, its state, and the amount. */
export function PaymentRow({ payment: p, onOpen }: { payment: PaymentView; onOpen: () => void }) {
  const status = paymentStatus(p);
  const cart = p.cart;
  const glyph = glyphFor(cart);
  // Exact, so a column of payments lines up: 104.00 above 93.20, not 104 above 93.20.
  const amount = gelExact(p.amount_tetri);

  return (
    <button type="button" className="prow" onClick={onOpen}>
      <Glyph icon={glyph.icon} shape={glyph.shape} color={glyph.color} />
      <span className="names">
        <b>{shopName(p.shop_id ?? cart?.shop_id ?? "")}</b>
        <small>
          {dateTime(p.created_at)}
          {cart && ` · ${t.history.items(itemCount(cart))}`}
        </small>
        <Status status={status} />
      </span>
      <strong className="end">{isVoid(p) ? <s>{amount}</s> : amount}</strong>
    </button>
  );
}
