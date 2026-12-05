import { demoPost,useDemoInfo } from '../components/DemoMode';
import { demoText as d } from '../strings';
import { useState } from "react";
import { api, type PaymentView, type SealCheck } from "../api";
import { BigMoney, Button, Chip, Confirm, Dialog, ErrorText, Facts, Icon, Shape, useAction } from "../components/ui";
import { dateTime, gel } from "../format";
import { disputeText, reasonLabel, shopName, stateText, t } from "../strings";
import { approvedByCustomer, paymentStatus } from "../view";

const DISPUTABLE = new Set(["held", "captured", "refunded"]);

/** Everything about one payment: what happened, in order, and what the customer can do now. */
export function PaymentDetail({
  payment: p,
  onChange,
  onClose,
}: {
  payment: PaymentView;
  onChange: () => void;
  onClose: () => void;
}) {
  const demo=useDemoInfo();
  const status = paymentStatus(p);
  const cart = p.cart;
  const shop = shopName(p.shop_id ?? cart?.shop_id ?? "");
  const receipts = [...p.receipts].sort((a, b) => a.payload.seq - b.payload.seq);
  const last = receipts.at(-1)?.payload;
  const [seal, setSeal] = useState<SealCheck | undefined>(undefined);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState("");
  const [checked, setChecked] = useState(false);
  const action = useAction();
  const sealAction = useAction();

  const verify = (receiptId: string) =>
    sealAction.run(async () => {
      setSeal(await api.verifyReceipt(receiptId));
    });

  const cancelHold = () =>
    action.run(async () => {
      await api.cancelHold(p.id);
      onChange();
    });

  const report = () =>
    action.run(async () => {
      await api.fileDispute({ payment_id: p.id, text: reportText });
      setReportOpen(false);
      onChange();
    });

  return (
    <Dialog label={`${shop} · ${gel(p.amount_tetri)}`} className="detail" onClose={onClose}>
      {() => (
        <section className="q-payment">
          <div className="q-payment-banner" data-state={status.key}>
            <Shape shape="ripple" />
            <div className="q-payment-byline">
              <span className="q-payment-icon">
                <Icon name={status.icon} />
              </span>
              <span>{status.label}</span>
            </div>
            <h3>{shop}</h3>
            <p className="q-payment-amount">
              <BigMoney tetri={p.amount_tetri} />
            </p>
            <p className="rail">
              <Icon name="card" size="sm" />
              {t.history.rail(p.rail)}
            </p>
          </div>

          <div className="q-payment-body">
            {/* An uncertain payment says how much is still reserved (design system, Payment states). */}
            {p.state === "unknown" ? <p>{t.history.unknownReserved(gel(p.amount_tetri))}</p> : status.note && <p>{status.note}</p>}

            {p.refunded_tetri !== undefined && p.refunded_tetri > 0 && (
              <Facts
                rows={[
                  { label: t.history.original, value: gel(p.amount_tetri) },
                  { label: t.history.refunded, value: gel(p.refunded_tetri) },
                ]}
              />
            )}

            {approvedByCustomer(p) || p.reasons.length > 0 ? (
              <p className="tags">
                {approvedByCustomer(p) && (
                  <Chip tone="attention" icon="lock">
                    {t.history.oneTimeApproval}
                  </Chip>
                )}
                {p.reasons.length > 0 && (
                  <span className="q-hint">
                    {t.history.reasons}: {p.reasons.map(reasonLabel).join(", ")}
                  </span>
                )}
              </p>
            ) : null}

            <div className="q-payment-actions">
              {demo?.simulator && p.state==='held' && <Button tone="action" busy={action.busy} onClick={()=>void action.run(async()=>{await demoPost('/api/demo/payments/'+p.id+'/deliver');onChange();})}>{d.deliver}</Button>}
              {p.state === "pending_approval" && (
                <a className="q-button" data-tone="action" href="#approvals" onClick={onClose}>
                  {t.history.reviewRequest}
                </a>
              )}
              {(p.state === "unknown" || p.state === "submitting") && (
                <Button
                  tone="quiet"
                  icon="search"
                  onClick={() => {
                    onChange();
                    setChecked(true);
                  }}
                >
                  {t.history.checkStatus}
                </Button>
              )}
              {p.state === "held" && (
                <Confirm
                  trigger={t.history.cancelHold}
                  warning={t.history.cancelHoldWarning(gel(p.amount_tetri))}
                  confirmLabel={t.history.cancelHoldConfirm}
                  busy={action.busy}
                  onConfirm={cancelHold}
                />
              )}
              {DISPUTABLE.has(p.state) && !p.dispute && !reportOpen && (
                <Button tone="quiet" icon="flag" onClick={() => setReportOpen(true)}>
                  {t.history.report}
                </Button>
              )}
            </div>

            {checked && (p.state === "unknown" || p.state === "submitting") && (
              <p className="q-hint" role="status">
                {t.history.stillUnknown}
              </p>
            )}

            {reportOpen && (
              <div className="report q-rise">
                <textarea
                  className="q-input"
                  rows={2}
                  value={reportText}
                  placeholder={t.history.reportPlaceholder}
                  onChange={(e) => setReportText(e.target.value)}
                />
                <div className="row-actions">
                  <Button tone="action" busy={action.busy} disabled={!reportText.trim()} onClick={report}>
                    {t.history.reportSend}
                  </Button>
                  <Button tone="quiet" onClick={() => setReportOpen(false)}>
                    {t.cancel}
                  </Button>
                </div>
              </div>
            )}

            {p.dispute && (
              <div className="q-evidence">
                <h4>
                  {t.history.dispute} · {disputeText.status[p.dispute.status]}
                </h4>
                <p>
                  <strong>{disputeText.outcome[p.dispute.outcome]}</strong>
                </p>
                <p>{p.dispute.reasoning}</p>
                <p className="q-hint">
                  {t.history.evidence}: <span className="mono">{p.dispute.evidence.join(", ")}</span>
                </p>
                <p className="q-hint">{t.history.deliverySimulated}</p>
              </div>
            )}

            <details className="q-disclosure" open>
              <summary>{t.history.timeline}</summary>
              <ol className="q-payment-events">
                <li>
                  <time>{dateTime(p.created_at)}</time>
                  {t.history.requested}
                </li>
                {receipts.map((r) => (
                  <li key={r.payload.id}>
                    <time>{dateTime(r.payload.at)}</time>
                    {stateText[r.payload.state].label}
                    <span className="receipt-no">{t.history.receiptNo(r.payload.seq)}</span>
                  </li>
                ))}
              </ol>
            </details>

            {!cart && <p className="q-hint">{t.history.noCart}</p>}
            {cart && (
            <details className="q-disclosure">
              <summary>
                {t.history.cart} · {t.history.items(cart.items.length)}
              </summary>
              <dl>
                {cart.items.map((item, i) => (
                  <div key={`${i}:${item.product_id}`}>
                    <dt>
                      {item.name} {item.qty > 1 && <span className="qty">{t.approvals.qty(item.qty)}</span>}
                    </dt>
                    <dd>{gel(item.qty * item.unit_price_tetri)}</dd>
                  </div>
                ))}
                <div>
                  <dt>{t.approvals.delivery}</dt>
                  <dd>{cart.fees_tetri === 0 ? t.approvals.free : gel(cart.fees_tetri)}</dd>
                </div>
              </dl>
            </details>
            )}

            {last && (
              <div className="seal">
                <span className="line-icon">
                  <Icon name="shield" />
                </span>
                <span className="seal-text">
                  <b>{t.history.seal.heading}</b>
                  {seal?.browser_valid!==undefined && <p role="status">{seal.browser_valid && seal.signature_valid && seal.binding_valid ? d.signatureOk : d.signatureBad}</p>}
                  <small>
                    {seal
                      ? // A receipt can only match its seal once the seal is written.
                        seal.seal === "pending"
                        ? t.history.seal.pending
                        : seal.ok
                          ? t.history.seal.ok
                          : t.history.seal.bad
                      : t.history.seal.note(last.seq)}
                    {seal?.solana_tx && (
                      <>
                        {" "}
                        <a href={`https://explorer.solana.com/tx/${encodeURIComponent(seal.solana_tx)}?cluster=devnet`} target="_blank" rel="noreferrer">
                          {t.history.seal.explorer}
                        </a>
                      </>
                    )}
                  </small>
                </span>
                <Button tone="quiet" busy={sealAction.busy} onClick={() => verify(last.id)}>
                  {t.history.seal.verify}
                </Button>
              </div>
            )}

            <ErrorText error={action.error ?? sealAction.error} />
          </div>
        </section>
      )}
    </Dialog>
  );
}
