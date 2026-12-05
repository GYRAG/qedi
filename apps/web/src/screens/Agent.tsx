import { useRef, useState } from "react";
import { chat, lari, reasonKa, type AgentEvent, type ApprovalRow, type CartView, type RuleRow } from "../api";

const DEFAULT = "შემიკვეთე კვირის საჭმელი: 2 პური, 1 ლიტრი რძე, 10 კვერცხი, 1 კგ ქათამი, ყველი და ხილი. მიწოდება ხვალ.";

interface Line { who: "me" | "agent"; text: string; kind?: AgentEvent["type"] }

export function AgentScreen({ rules, approvals, onChanged, goApprove }: { rules: RuleRow[]; approvals: ApprovalRow[]; onChanged: () => void; goApprove: () => void }) {
  const [msg, setMsg] = useState(DEFAULT);
  const [lines, setLines] = useState<Line[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const active = rules.find((r) => r.key_status === "active");

  async function send() {
    const text = msg.trim(); if (!text) return;
    setBusy(true); setMsg(""); setLines((l) => [...l, { who: "me", text }]);
    await chat(text, (e) => {
      if (e.data?.tool === "create_cart" && e.data.cart) setCart(e.data.cart as CartView);
      const t = e.type === "decision" && e.data ? decisionLine(e.data as { status: string; reasons: string[] }, e.text) : e.text;
      setLines((l) => [...l, { who: "agent", text: t, kind: e.type }]);
      setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth" }), 0);
      if (e.type === "decision") onChanged();
    });
    setBusy(false); onChanged();
  }

  const perOrder = active?.rule.per_order_max_tetri;

  return (
    <section className="agent">
      <div className="card chat">
        {!active && <div className="note">ჯერ „ჩემი წესები“-ში დაადასტურეთ წესი, თორემ აგენტი ვერ გადაიხდის.</div>}
        <div className="log">
          {lines.length === 0 && <p className="hint">მიეცით აგენტს დავალება. ის მაღაზიაში ეძებს, აწყობს კალათას და ბანკს სთხოვს გადახდას თქვენი წესის ფარგლებში.</p>}
          {lines.map((l, i) => <div key={i} className={`msg ${l.who} ${l.kind ?? ""}`}>{l.text}</div>)}
          <div ref={end} />
        </div>
        {approvals.length > 0 && <button className="primary wide" onClick={goApprove}>აგენტი თქვენს დადასტურებას ელოდება →</button>}
        <div className="row">
          <textarea rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <button className="primary" disabled={busy} onClick={send}>{busy ? "…" : "გაგზავნა"}</button>
        </div>
      </div>
      <div className="card side">
        <h3>კალათა</h3>
        {!cart ? <p className="hint">ჯერ ცარიელია.</p> : (
          <>
            <table className="items"><tbody>
              {cart.items.map((i) => <tr key={i.product_id}><td>{i.name}</td><td>×{i.qty}</td><td className="num">{lari(i.unit_price_tetri * i.qty)}</td></tr>)}
              <tr className="fee"><td>მიწოდება</td><td /><td className="num">{lari(cart.fees_tetri)}</td></tr>
              <tr className="total"><td>სულ</td><td /><td className="num">{lari(cart.total_tetri)}</td></tr>
            </tbody></table>
            {perOrder ? (
              <>
                <div className={`meter ${cart.total_tetri > perOrder ? "over" : ""}`}><div style={{ width: `${Math.min(100, (cart.total_tetri / perOrder) * 100)}%` }} /></div>
                <div className="small">{cart.total_tetri > perOrder ? `ლიმიტს (${lari(perOrder)}) აჭარბებს ${lari(cart.total_tetri - perOrder)}-ით` : `ლიმიტის ფარგლებშია (${lari(perOrder)})`}</div>
              </>
            ) : null}
          </>
        )}
        {active && <p className="hint">თვეში დარჩა: {lari(active.remaining.period_tetri ?? 0)}</p>}
      </div>
    </section>
  );
}

function decisionLine(d: { status: string; reasons: string[] }, fallback: string) {
  if (d.status === "approved") return "✔ ბანკმა დაადასტურა, თანხა დაიბლოკა.";
  if (d.status === "pending_approval") return `⏳ ბანკი თქვენს თანხმობას ითხოვს: ${d.reasons.map(reasonKa).join(", ")}`;
  if (d.status === "declined") return `✘ ბანკმა უარი თქვა: ${d.reasons.map(reasonKa).join(", ")}`;
  return fallback;
}
