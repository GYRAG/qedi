import { useState } from "react";
import { api, lari, reasonKa, STATE_KA, type PaymentRow } from "../api";

export function HistoryScreen({ payments }: { payments: PaymentRow[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, string>>({});

  async function verify(id: string) {
    setChecks((c) => ({ ...c, [id]: "ვამოწმებ…" }));
    try {
      const v = await api.verify(id);
      const seal = v.seal === "sealed" ? " · Solana Devnet-ზე დალუქულია" : v.seal === "pending" ? " · ლუქი მალე დაიდება" : "";
      setChecks((c) => ({ ...c, [id]: (v.ok ? "✔ ბანკის ხელმოწერა სწორია" : "✘ ხელმოწერა არასწორია") + seal + (v.explorer ? `|${v.explorer}` : "") }));
    } catch (e) { setChecks((c) => ({ ...c, [id]: `შეცდომა: ${(e as Error).message}` })); }
  }

  if (!payments.length) return <section className="stack"><div className="card muted">ოპერაციები ჯერ არ არის.</div></section>;

  return (
    <section className="stack">
      {payments.map((p) => (
        <div key={p.payment_id} className="card">
          <button className="rowbtn" onClick={() => setOpen(open === p.payment_id ? null : p.payment_id)}>
            <span className={`pill s-${p.state}`}>{STATE_KA[p.state] ?? p.state}</span>
            <span className="grow">{p.cart.items.length} ნივთი · {new Date(p.created_at).toLocaleString("ka-GE")}</span>
            <b>{lari(p.amount_tetri)}</b>
          </button>
          {p.reasons.length > 0 && (p.approval_id && p.state !== "declined" && p.state !== "pending_approval"
            ? <div className="note small">თქვენ ერთჯერადად დაადასტურეთ: {p.reasons.map(reasonKa).join(", ")}</div>
            : <div className="why">{p.reasons.map(reasonKa).join(", ")}</div>)}
          {open === p.payment_id && (
            <div className="detail">
              <table className="items"><tbody>
                {p.cart.items.map((i) => <tr key={i.product_id}><td>{i.name}</td><td>×{i.qty}</td><td className="num">{lari(i.unit_price_tetri * i.qty)}</td></tr>)}
                <tr className="fee"><td>მიწოდება</td><td /><td className="num">{lari(p.cart.fees_tetri)}</td></tr>
              </tbody></table>
              <div className="label">ქვითრები (ბანკის ხელმოწერით)</div>
              {p.receipts.map((r) => {
                const [msg, link] = (checks[r.id] ?? "").split("|");
                return (
                  <div key={r.id} className="receipt">
                    <span>#{r.seq} · {STATE_KA[r.state] ?? r.state} · {new Date(r.at).toLocaleTimeString("ka-GE")}</span>
                    <button onClick={() => verify(r.id)}>შემოწმება</button>
                    {msg && <span className="small">{msg} {link && <a href={link} target="_blank" rel="noreferrer">explorer</a>}</span>}
                  </div>
                );
              })}
              <p className="hint">რელსი: {p.rail === "simulator" ? "TBC-ის სიმულატორი (სადემო)" : p.rail}</p>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
