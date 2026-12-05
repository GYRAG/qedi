import { useEffect, useState } from "react";
import { Clock, Fingerprint, Check } from "lucide-react";
import { lari, reasonKa, type ApprovalRow } from "../api";
import { countdown, delay } from "../lib/ui";
import { Button } from "./Button";

const PREVIEW_ROWS = 5;

/**
 * The approval itself: amount, why the bank asks, the basket, and passkey / decline.
 * Used in the app's sheet and in the phone preview on the landing page.
 * onApprove resolves true when the bank accepted; onDecline is fire-and-forget.
 */
export function ApprovalContent({ approval, onApprove, onDecline }: {
  approval: ApprovalRow;
  onApprove: () => Promise<boolean>;
  onDecline: () => void | Promise<void>;
}) {
  const [phase, setPhase] = useState<"idle" | "authorizing" | "done">("idle");
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const left = countdown(approval.expires_at, now);
  const items = approval.cart.items;
  const shown = expanded ? items : items.slice(0, PREVIEW_ROWS);
  const hidden = items.length - shown.length;
  const over = approval.per_order_max_tetri ? approval.amount_tetri - approval.per_order_max_tetri : 0;
  const overLimit = approval.reasons.includes("OVER_PER_ORDER") && approval.per_order_max_tetri;

  async function approve() {
    setPhase("authorizing");
    const [ok] = await Promise.all([onApprove(), delay(700)]);
    setPhase(ok ? "done" : "idle");
  }

  return (
    <div className="approval">
      <div>
        <div className="approval__shop">{approval.shop_name}</div>
        <div className="approval__amount money">{lari(approval.amount_tetri)}</div>
      </div>

      <div className="approval__why">
        <Clock aria-hidden="true" />
        <div>
          <strong>რატომ გეკითხებით:</strong>{" "}
          {overLimit
            ? `ერთ შეკვეთაზე ლიმიტს (${lari(approval.per_order_max_tetri!)}) აჭარბებს ${lari(over)}-ით.`
            : approval.reasons.map(reasonKa).join(", ")}
        </div>
      </div>

      <div>
        <table className="lines">
          <tbody>
            {shown.map((i) => (
              <tr key={i.product_id}>
                <td>{i.name}</td>
                <td className="qty">×{i.qty}</td>
                <td className="num money">{lari(i.unit_price_tetri * i.qty)}</td>
              </tr>
            ))}
            <tr className="fee">
              <td>მიწოდება{approval.cart.delivery_slot?.label ? ` · ${approval.cart.delivery_slot.label}` : ""}</td>
              <td />
              <td className="num money">{lari(approval.cart.fees_tetri)}</td>
            </tr>
            <tr className="total">
              <td>სულ</td>
              <td />
              <td className="num money">{lari(approval.cart.total_tetri)}</td>
            </tr>
          </tbody>
        </table>
        {items.length > PREVIEW_ROWS && (
          <button type="button" className="linkbtn" onClick={() => setExpanded((x) => !x)} aria-expanded={expanded}>
            {expanded ? "ნივთების დამალვა" : `კიდევ ${hidden} ნივთი`}
          </button>
        )}
      </div>

      <div className="approval__countdown" aria-live="off">
        <Clock aria-hidden="true" />
        {left.expired ? "ვადა გავიდა. ამ კალათაზე აღარ შეიძლება დადასტურება" : `ვადა: ${left.text}`}
      </div>

      {phase === "done" ? (
        <div className="approval__ok" role="status">
          <Check aria-hidden="true" /> დადასტურდა
        </div>
      ) : (
        <div className="approval__actions">
          <Button
            variant="primary"
            size="lg"
            block
            pulse={phase === "authorizing"}
            loading={phase === "authorizing"}
            disabled={left.expired}
            onClick={approve}
            icon={<Fingerprint aria-hidden="true" />}
          >
            {phase === "authorizing" ? "მოწმდება…" : "დადასტურება passkey-ით"}
          </Button>
          <Button variant="secondary" size="lg" block onClick={() => onDecline()} disabled={phase === "authorizing"}>
            უარი
          </Button>
        </div>
      )}

      <p className="approval__note">ეს თანხმობა ეხება მხოლოდ ამ კალათას. წესი არ იცვლება.</p>
    </div>
  );
}
