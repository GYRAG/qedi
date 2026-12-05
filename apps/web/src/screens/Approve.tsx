import { useState } from "react";
import { api, lari, reasonKa, type ApprovalRow } from "../api";

export function ApproveScreen({ approvals, onChanged }: { approvals: ApprovalRow[]; onChanged: () => void }) {
  const [result, setResult] = useState<string | null>(null);

  async function answer(a: ApprovalRow, approve: boolean) {
    const r = await api.answer(a.id, approve);
    setResult(approve
      ? (r.status === "approved" ? `დადასტურდა: ${lari(a.amount_tetri)} დაიბლოკა მხოლოდ ამ კალათისთვის. შემდეგ შეკვეთაზე ლიმიტი ისევ ${a.per_order_max_tetri ? lari(a.per_order_max_tetri) : "იგივეა"}.` : `ვერ დადასტურდა: ${r.reasons.map(reasonKa).join(", ")}`)
      : "უარი ითქვა. თანხა არ დაბლოკილა, მაღაზიას არაფერი გადაეხადა.");
    onChanged();
  }

  if (!approvals.length) return (
    <section className="stack">
      {result && <div className="note">{result}</div>}
      <div className="card muted">დასადასტურებელი არაფერია. როცა აგენტი წესს გასცდება, აქ გამოჩნდება.</div>
    </section>
  );

  return (
    <section className="stack">
      {result && <div className="note">{result}</div>}
      {approvals.map((a) => (
        <div key={a.id} className="card accent">
          <h2>შესყიდვის დადასტურება</h2>
          <p>აგენტს სურს გადაიხადოს <b>{lari(a.amount_tetri)}</b> — {a.shop_name}</p>
          <div className="why">რატომ გეკითხებით: {a.reasons.map(reasonKa).join(", ")}{a.per_order_max_tetri ? ` (ლიმიტი ${lari(a.per_order_max_tetri)})` : ""}</div>
          <table className="items">
            <tbody>
              {a.cart.items.map((i) => (
                <tr key={i.product_id}><td>{i.name}</td><td>×{i.qty}</td><td className="num">{lari(i.unit_price_tetri * i.qty)}</td></tr>
              ))}
              <tr className="fee"><td>მიწოდება{a.cart.delivery_slot?.label ? ` · ${a.cart.delivery_slot.label}` : ""}</td><td /><td className="num">{lari(a.cart.fees_tetri)}</td></tr>
              <tr className="total"><td>სულ</td><td /><td className="num">{lari(a.cart.total_tetri)}</td></tr>
            </tbody>
          </table>
          <p className="hint">ეს თანხმობა ეხება მხოლოდ ამ კალათას. წესი არ იცვლება. ვადა: {new Date(a.expires_at).toLocaleTimeString("ka-GE")}</p>
          <div className="row">
            <button className="primary" onClick={() => answer(a, true)}>🔐 დადასტურება passkey-ით</button>
            <button className="danger" onClick={() => answer(a, false)}>უარი</button>
          </div>
        </div>
      ))}
    </section>
  );
}
