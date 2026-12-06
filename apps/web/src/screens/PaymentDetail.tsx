import { demoPost,useDemoInfo } from '../components/DemoMode';
import { demoText as d } from '../strings';
import { useState } from "react";
import { api, ApiError, type PaymentView, type SealCheck } from "../api";
import { Button, Chip, Confirm, Dialog, ErrorText, Facts, Icon, useAction } from "../components/ui";
import { dateTime, gel } from "../format";
import { disputeText, reasonLabel, shopName, stateText, t } from "../strings";
import { PaymentBanner, CartBreakdown } from "../components/PaymentSummary";
import { receiptCheckFor } from "../payment-presentation";
import { approvedByCustomer, paymentStatus } from "../view";

// Like the bank: only money that's held or captured can be disputed.
const DISPUTABLE = new Set(["held", "captured"]);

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
  // The shop's latest word on delivery (simulated in the demo).
  const delivery = p.deliveries?.at(-1)?.payload;
  const [verified, setVerified] = useState<{ receiptId: string; result: SealCheck }>();
  const seal = receiptCheckFor(last?.id, verified);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState("");
  const [checked, setChecked] = useState(false);
  const action = useAction();
  const sealAction = useAction();

  const verify = (receiptId: string) =>
    sealAction.run(async () => {
      setVerified({ receiptId, result: await api.verifyReceipt(receiptId) });
    });

  const cancelHold = () =>
    action.run(async () => {
      await api.cancelHold(p.id);
      onChange();
    });

  const report = () =>
    action.run(async () => {
      try {
        await api.fileDispute({ payment_id: p.id, text: reportText });
      } catch (err) {
        const ours = err instanceof ApiError ? t.history.reportErrors[err.code] : undefined;
        if (!ours) throw err;
        if (err instanceof ApiError && err.code === "DISPUTE_EXISTS") onChange(); // the existing one shows up
        throw new Error(ours);
      }
      setReportOpen(false);
      onChange();
    });

  return (
    <Dialog label={`${shop} · ${gel(p.amount_tetri)}`} className="detail" onClose={onClose}>
      {() => (
        <section className="q-payment" data-payment-state={p.state}>
          <PaymentBanner payment={p} />

          <div className="q-payment-body">
            {cart ? <CartBreakdown cart={cart} /> : <p className="q-hint">{t.history.noCart}</p>}
            {/* An uncertain payment says how much is still reserved (design system, Payment states). */}
            {p.state === "unknown" ? <p>{t.history.unknownReserved(gel(p.amount_tetri))}</p> : status.note && <p className="payment-note">{status.note}</p>}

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

            </div>

            {delivery && (
              <p className="payment-delivery">
                {t.history.delivery[delivery.kind]} · <span className="q-hint">{dateTime(delivery.at)} · {t.history.deliveryDemo}</span>
              </p>
            )}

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
                <p>{disputeText.forCustomer[p.dispute.outcome]}</p>
                {p.dispute.status === "recommended" && p.dispute.outcome !== "customer_purchase" && (
                  <p className="q-hint">{disputeText.pending}</p>
                )}
                <details className="q-disclosure">
                  <summary>{disputeText.details}</summary>
                  <p>{p.dispute.reasoning}</p>
                  <p className="q-hint">{t.history.evidence}:</p>
                  <ul className="mono dispute-evidence">
                    {p.dispute.evidence.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                  <p className="q-hint">{t.history.deliverySimulated}</p>
                </details>
              </div>
            )}

            {last && (
              <section className="receipt-ticket" key={last.id} data-state={last.state}>
              <div className="receipt-divider" aria-hidden="true" />
              <div className="seal receipt-reveal" data-state={last.state}>
                <span className="line-icon">
                  <Icon name="shield" />
                </span>
                <span className="seal-text">
                  <b>{t.history.receiptNo(last.seq)} · {stateText[last.state].label}</b>
                  <span className="order-reference">{t.chat.orderReference} <span className="mono">{p.id.slice(-8)}</span></span>
                  {seal?.browser_valid!==undefined && <p role="status">{seal.browser_valid && seal.signature_valid && seal.binding_valid ? d.signatureOk : d.signatureBad}</p>}
                  <small>
                    {seal
                      ? // A receipt can only match its seal once the seal is written.
                        seal.seal === "pending" && !seal.merkle_root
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
                <details className="q-disclosure receipt-identifiers"><summary>{t.history.receiptDetails}</summary><dl>
                  <div><dt>{t.history.paymentId}</dt><dd>{p.id}</dd></div>
                  <div><dt>{t.history.receiptId}</dt><dd>{last.id}</dd></div>
                  {cart && <div><dt>{t.history.cartId}</dt><dd>{cart.id}</dd></div>}
                </dl></details>
              </div>
              </section>
            )}

            <div className="payment-secondary">
              {DISPUTABLE.has(p.state) && !p.dispute && !reportOpen && (
                <Button tone="quiet" icon="flag" onClick={() => setReportOpen(true)}>
                  {t.history.report}
                </Button>
              )}
            </div>

            <details className="q-disclosure payment-history">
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


            <ErrorText error={action.error ?? sealAction.error} />
          </div>
        </section>
      )}
    </Dialog>
  );
}
