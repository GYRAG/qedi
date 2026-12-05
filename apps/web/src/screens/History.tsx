import { useMemo, useState } from "react";
import { ChevronDown, ShieldCheck, ShieldAlert, ListFilter, ReceiptText } from "lucide-react";
import { api, lari, reasonKa, type PaymentRow } from "../api";
import { Badge, StatusIcon } from "../components/Badge";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { EmptyState } from "../components/EmptyState";
import { SkeletonLines } from "../components/Skeleton";
import { cx, dayLabel, matchesFilter, stateLabel, stateTone, type HistoryFilter } from "../lib/ui";

const FILTERS: [HistoryFilter, string][] = [["all", "ყველა"], ["approved", "დადასტურებული"], ["ask", "გეკითხება"], ["declined", "უარი"]];

type Check = { state: "loading" } | { state: "done"; ok: boolean; seal?: string; explorer?: string } | { state: "error"; text: string };

export function HistoryScreen({ payments }: { payments: PaymentRow[] | null }) {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Check>>({});

  async function verify(receiptId: string) {
    setChecks((c) => ({ ...c, [receiptId]: { state: "loading" } }));
    try {
      const v = await api.verify(receiptId);
      setChecks((c) => ({ ...c, [receiptId]: { state: "done", ok: v.ok, seal: v.seal, explorer: v.explorer } }));
    } catch (e) {
      setChecks((c) => ({ ...c, [receiptId]: { state: "error", text: (e as Error).message } }));
    }
  }

  const groups = useMemo(() => {
    const now = new Date();
    const list = (payments ?? []).filter((p) => matchesFilter(p, filter));
    const map = new Map<string, PaymentRow[]>();
    for (const p of list) {
      const k = dayLabel(p.created_at, now);
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()];
  }, [payments, filter]);

  return (
    <section style={{ display: "grid", gap: "var(--s-5)" }} aria-label="ოპერაციების ისტორია">
      <div className="filters" role="group" aria-label="ფილტრი">
        {FILTERS.map(([id, label]) => (
          <Chip key={id} pressed={filter === id} onClick={() => setFilter(id)} icon={id === "all" ? <ListFilter aria-hidden="true" /> : undefined}>{label}</Chip>
        ))}
      </div>

      {payments === null ? (
        <div className="card"><SkeletonLines rows={4} /></div>
      ) : payments.length === 0 ? (
        <div className="card card--muted">
          <EmptyState icon={<ReceiptText aria-hidden="true" />}>ოპერაციები ჯერ არ არის. პირველი გადახდა აქ გამოჩნდება.</EmptyState>
        </div>
      ) : groups.length === 0 ? (
        <div className="card card--muted"><EmptyState icon={<ReceiptText aria-hidden="true" />}>ამ ფილტრით ოპერაცია არ არის.</EmptyState></div>
      ) : groups.map(([day, items]) => (
        <div key={day} className="day">
          <div className="day__label">{day}</div>
          {items.map((p) => {
            const tone = stateTone(p.state);
            const expanded = open === p.payment_id;
            const approvedByYou = Boolean(p.approval_id) && p.state !== "declined" && p.state !== "pending_approval";
            return (
              <article key={p.payment_id} className="tx">
                <button
                  type="button"
                  className="tx__btn"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : p.payment_id)}
                >
                  <span className={cx("tx__ic")} aria-hidden="true"><StatusIcon tone={tone} /></span>
                  <span style={{ minWidth: 0 }}>
                    <span className="tx__title" style={{ display: "block" }}>{p.cart.items.length} ნივთი · სუპერმარკეტი „ბაზარი“</span>
                    <span className="tx__sub">
                      <span>{new Date(p.created_at).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                      <Badge tone={tone}>{stateLabel(p.state)}</Badge>
                    </span>
                  </span>
                  <span className="tx__amt">
                    <b className="money">{lari(p.amount_tetri)}</b>
                    <ChevronDown aria-hidden="true" width={18} height={18} style={{ transform: expanded ? "rotate(180deg)" : undefined, color: "var(--ink-2)", transition: "transform .2s" }} />
                  </span>
                </button>

                {expanded && (
                  <div className="tx__detail">
                    {p.reasons.length > 0 && (
                      approvedByYou
                        ? <div className="notice notice--info"><span className="notice__body">თქვენ ერთჯერადად დაადასტურეთ: {p.reasons.map(reasonKa).join(", ")}</span></div>
                        : <div className="notice notice--ask"><span className="notice__body">{p.reasons.map(reasonKa).join(", ")}</span></div>
                    )}

                    <table className="cart__list">
                      <tbody>
                        {p.cart.items.map((i) => (
                          <tr key={i.product_id}>
                            <td>{i.name}</td>
                            <td className="q">×{i.qty}</td>
                            <td className="n money">{lari(i.unit_price_tetri * i.qty)}</td>
                          </tr>
                        ))}
                        <tr className="fee"><td>მიწოდება</td><td /><td className="n money">{lari(p.cart.fees_tetri)}</td></tr>
                      </tbody>
                    </table>

                    <div>
                      <h3 style={{ fontSize: "var(--fs-md)", marginBottom: "var(--s-3)" }}>ქვითრები (ბანკის ხელმოწერით)</h3>
                      <div className="receipts">
                        {p.receipts.map((r) => {
                          const rt = stateTone(r.state);
                          const c = checks[r.id];
                          return (
                            <div key={r.id} className="receipt">
                              <span className={cx("receipt__dot", rt === "ok" && "is-ok", rt === "no" && "is-no", rt === "ask" && "is-ask")} aria-hidden="true">
                                <StatusIcon tone={rt} />
                              </span>
                              <div className="receipt__body">
                                <span>#{r.seq} · {stateLabel(r.state)}</span>
                                <small>{new Date(r.at).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false })}</small>
                                {c?.state === "done" && (
                                  <div className="verify">
                                    <div className={cx("notice", c.ok ? "notice--ok" : "notice--no")} role="status">
                                      {c.ok ? <ShieldCheck aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}
                                      <span className="notice__body">
                                        {c.ok ? "ბანკის ხელმოწერა სწორია" : "ხელმოწერა არასწორია"}
                                        {c.ok && c.seal === "sealed" ? " · Solana Devnet-ზე დალუქულია" : c.ok && c.seal === "pending" ? " · ლუქი მალე დაიდება" : ""}
                                        {c.explorer && <> · <a href={c.explorer} target="_blank" rel="noreferrer">explorer</a></>}
                                      </span>
                                    </div>
                                  </div>
                                )}
                                {c?.state === "error" && <span className="notice notice--no" role="status"><span className="notice__body">შეცდომა: {c.text}</span></span>}
                              </div>
                              <Button variant="secondary" onClick={() => verify(r.id)} disabled={c?.state === "loading"} loading={c?.state === "loading"}>
                                ქვითრის შემოწმება
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <p style={{ fontSize: "var(--fs-xs)", color: "var(--ink-2)" }}>
                      რელსი: {p.rail === "simulator" ? "სადემო სიმულატორი" : p.rail}
                    </p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ))}
    </section>
  );
}
