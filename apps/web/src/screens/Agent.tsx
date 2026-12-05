import { useRef, useState } from "react";
import { Ban, Bot, Check, CircleAlert, Clock, Send, ShoppingBasket, ScrollText } from "lucide-react";
import { chat, lari, reasonKa, type AgentEvent, type ApprovalRow, type CartView, type RuleRow } from "../api";
import { Button } from "../components/Button";
import { Chip } from "../components/Chip";
import { EmptyState } from "../components/EmptyState";
import { ProgressBar } from "../components/ProgressBar";

const DEFAULT = "შემიკვეთე კვირის საჭმელი: 2 პური, 1 ლიტრი რძე, 10 კვერცხი, 1 კგ ქათამი, ყველი და ხილი. მიწოდება ხვალ.";
const HOUSEHOLD = "იყიდე საოჯახო ნივთები: 2 შეფუთვა ქაღალდის ხელსახოცი და ნაგვის პარკები. მიწოდება ხვალ.";

type Entry =
  | { id: number; who: "me"; text: string }
  | { id: number; who: "agent"; text: string }
  | { id: number; who: "step"; text: string }
  | { id: number; who: "decision"; text: string; status: string }
  | { id: number; who: "error"; text: string };
type EntryInput = Entry extends infer E ? (E extends { id: number } ? Omit<E, "id"> : never) : never;

export function AgentScreen({ rules, approvals, onChanged, goApprove, goRules }: {
  rules: RuleRow[] | null; approvals: ApprovalRow[]; onChanged: () => void; goApprove: () => void; goRules: () => void;
}) {
  const [msg, setMsg] = useState(DEFAULT);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const active = rules?.find((r) => r.key_status === "active");
  const perOrder = active?.rule.per_order_max_tetri;
  const left = active?.remaining.period_tetri;

  const push = (e: EntryInput) => {
    setEntries((xs) => [...xs, { ...e, id: ++seq.current } as Entry]);
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 0);
  };

  async function send(text = msg) {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setMsg("");
    push({ who: "me", text: t });
    await chat(t, (e: AgentEvent) => {
      if (e.data?.tool === "create_cart" && e.data.cart) setCart(e.data.cart as CartView);
      if (e.type === "step") push({ who: "step", text: e.text });
      else if (e.type === "decision") {
        const d = (e.data ?? {}) as { status?: string; reasons?: string[] };
        push({ who: "decision", text: decisionText(d.status ?? "", d.reasons ?? [], e.text), status: d.status ?? "" });
      }
      else if (e.type === "error") push({ who: "error", text: e.text });
      else push({ who: "agent", text: e.text });
      if (e.type === "decision") onChanged();
    });
    setBusy(false);
    onChanged();
  }

  // The last step is still running while the agent is busy.
  const lastIsStep = entries.length > 0 && entries[entries.length - 1].who === "step";

  return (
    <section className="agent-grid" aria-label="აგენტი">
      <div className="card chat">
        <div className="chat__head">
          <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", fontWeight: 600 }}>
            <Bot aria-hidden="true" width={20} height={20} /> აგენტი
          </div>
          {active ? <span className="badge badge--ok"><Check aria-hidden="true" />წესი მოქმედებს</span> : <span className="badge badge--neutral"><Ban aria-hidden="true" />წესი არ არის</span>}
        </div>

        {!active && (
          <div style={{ padding: "var(--s-4) var(--s-5) 0" }}>
            <div className="notice notice--ask" role="status">
              <CircleAlert aria-hidden="true" />
              <span className="notice__body" style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)", alignItems: "center" }}>
                ჯერ „ჩემი წესები“-ში დაადასტურეთ წესი, თორემ აგენტი ვერ გადაიხდის.
                <Button variant="secondary" size="md" icon={<ScrollText aria-hidden="true" />} onClick={goRules}>წესებზე გადასვლა</Button>
              </span>
            </div>
          </div>
        )}

        <div className="chat__log" role="log" aria-live="polite" aria-label="საუბრის ისტორია">
          {entries.length === 0 ? (
            <div className="chat__empty">
              <Bot aria-hidden="true" width={36} height={36} style={{ color: "var(--primary-ink)" }} />
              <p>მიეცით აგენტს დავალება. ის მაღაზიაში ეძებს, აწყობს კალათას და ბანკს სთხოვს გადახდას თქვენი წესის ფარგლებში.</p>
            </div>
          ) : entries.map((e, i) => {
            if (e.who === "me") return <div key={e.id} className="bubble bubble--me">{e.text}</div>;
            if (e.who === "agent") return <div key={e.id} className="bubble bubble--agent">{e.text}</div>;
            if (e.who === "step") {
              const running = busy && lastIsStep && i === entries.length - 1;
              return (
                <div key={e.id} className="step-row">
                  {running ? <span className="spin" aria-label="მიმდინარეობს" /> : <Check aria-hidden="true" />}
                  <span>{e.text}</span>
                </div>
              );
            }
            if (e.who === "error") return <div key={e.id} className="decision decision--error"><strong><CircleAlert aria-hidden="true" />შეცდომა</strong>{e.text}</div>;
            const tone = e.status === "approved" ? "ok" : e.status === "pending_approval" ? "ask" : "no";
            const Icon = tone === "ok" ? Check : tone === "ask" ? Clock : Ban;
            const title = tone === "ok" ? "დადასტურდა" : tone === "ask" ? "გელოდებათ" : "უარი";
            return (
              <div key={e.id} className={`decision decision--${tone}`} role="status">
                <strong><Icon aria-hidden="true" />{title}</strong>
                {e.text}
              </div>
            );
          })}
          <div ref={end} />
        </div>

        {approvals.length > 0 && (
          <div style={{ padding: "0 var(--s-5)" }}>
            <Button variant="ask" block onClick={goApprove} icon={<Clock aria-hidden="true" />}>
              აგენტი თქვენს დადასტურებას ელოდება
            </Button>
          </div>
        )}

        <div className="chat__foot">
          <div className="quick">
            <Chip onClick={() => send(DEFAULT)}>კვირის საჭმელი</Chip>
            <Chip onClick={() => send(HOUSEHOLD)}>საოჯახო ნივთები</Chip>
          </div>
          <div className="chat__input">
            <label className="sr-only" htmlFor="agent-msg">დავალება აგენტს</label>
            <textarea
              id="agent-msg"
              className="textarea"
              rows={2}
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="მაგალითად: შემიკვეთე კვირის საჭმელი"
            />
            <Button variant="primary" disabled={!msg.trim()} loading={busy} onClick={() => send()} aria-label="გაგზავნა" icon={<Send aria-hidden="true" />}>
              {busy ? "" : "გაგზავნა"}
            </Button>
          </div>
        </div>
      </div>

      <details className="card cart" open>
        <summary className="cart__summary">
          <span>კალათა</span>
          <span className="money">{cart ? lari(cart.total_tetri) : "—"}</span>
        </summary>
        <div className="cart__body" style={{ display: "grid", gap: "var(--s-4)" }}>
          {!cart ? (
            <EmptyState icon={<ShoppingBasket aria-hidden="true" />}>ჯერ ცარიელია. აგენტი კალათას აქ აჩვენებს.</EmptyState>
          ) : (
            <>
              <table className="cart__list">
                <tbody>
                  {cart.items.map((i) => (
                    <tr key={i.product_id}>
                      <td>{i.name}</td>
                      <td className="q">×{i.qty}</td>
                      <td className="n money">{lari(i.unit_price_tetri * i.qty)}</td>
                    </tr>
                  ))}
                  <tr className="fee">
                    <td>მიწოდება</td><td />
                    <td className="n money">{lari(cart.fees_tetri)}</td>
                  </tr>
                  <tr className="total">
                    <td>სულ</td><td />
                    <td className="n money">{lari(cart.total_tetri)}</td>
                  </tr>
                </tbody>
              </table>
              {perOrder ? (
                <div className="cart__limit">
                  <ProgressBar value={(cart.total_tetri / perOrder) * 100} tone={cart.total_tetri > perOrder ? "ask" : "ok"} label="კალათის ჯამი ერთ შეკვეთაზე ლიმიტთან შედარებით" />
                  <div className={`small ${cart.total_tetri > perOrder ? "over" : ""}`}>
                    {cart.total_tetri > perOrder
                      ? `ლიმიტს (${lari(perOrder)}) აჭარბებს ${lari(cart.total_tetri - perOrder)}-ით. ბანკი გკითხავთ.`
                      : `ლიმიტის ფარგლებშია (${lari(perOrder)}).`}
                  </div>
                </div>
              ) : null}
            </>
          )}
          {left !== undefined && <p style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)" }}>თვეში დარჩა: {lari(left)}</p>}
        </div>
      </details>
    </section>
  );
}

function decisionText(status: string, reasons: string[], fallback: string) {
  if (status === "approved") return "ბანკმა დაადასტურა, თანხა დაიბლოკა.";
  if (status === "pending_approval") return `ბანკი თქვენს თანხმობას ითხოვს: ${reasons.map(reasonKa).join(", ")}`;
  if (status === "declined") return `ბანკმა უარი თქვა: ${reasons.map(reasonKa).join(", ")}`;
  return fallback;
}
