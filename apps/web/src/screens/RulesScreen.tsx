import { useState, type CSSProperties } from "react";
import { api, unlessMissing, type ApprovalView, type PaymentView, type RuleView } from "../api";
import { RuleLimits } from "../components/PaymentSummary";
import { FoldedRing } from "../components/FoldedRing";
import {
  Button, Chip, CountingMoney, Dialog, ErrorText, Glyph, Icon, Loading, Money, Notice, Shape, Unavailable, useAction, useLoad,
} from "../components/ui";
import { date, gel, gelExact, maskedAccount } from "../format";
import { methodOf } from "../passkey";
import { shopName, t } from "../strings";
import { budgetView, ruleLines, type BudgetView } from "../view";
import { PaymentRow } from "./HistoryScreen";
import { PaymentDetail } from "./PaymentDetail";
import { RuleSetup } from "./RuleSetup";

const RECENT = 3;

/** "My rules": the overview. Budget first, then the waiting request beside recent payments. */
export function RulesScreen({ tick, onChange }: { tick: number; onChange: () => void }) {
  const { data, error } = useLoad(
    // Cards and approvals may not be served by the bank yet: those parts then say so, the rest still shows.
    () => Promise.all([unlessMissing(api.listCards()), api.listRules(), unlessMissing(api.listApprovals()), api.listPayments()]),
    tick,
  );
  const [setupOpen, setSetupOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [openPayment, setOpenPayment] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [heldAfterRevoke, setHeldAfterRevoke] = useState<PaymentView[] | undefined>(undefined);
  const action = useAction();

  if (!data) return error ? <ErrorText error={error} /> : <Loading />;
  const [cards, rules, approvals, payments] = data;
  const card = cards?.[0];
  // Without the cards route, setting up a rule is still offered; the bank says what it can't do yet.
  const canSetUp = !!card || cards === null;
  // The rule with the active key, as the bank returns it; else the newest (the bank lists newest first).
  const current = rules.find((r) => r.key?.status === "active") ?? rules[0];
  const key = current?.key;
  const keyActive = key?.status === "active";
  const unresolved = payments.filter(p => ["unknown", "submitting", "reserved"].includes(p.state));
  const held = payments.filter((p) => p.state === "held");
  const budget = current ? budgetView(current) : undefined;
  const shown = payments.find((p) => p.id === openPayment);

  const saveCard = () =>
    action.run(async () => {
      const { approval_url } = await api.saveCard();
      if (approval_url) window.open(approval_url, "_blank", "noopener");
      else setMessage(t.card.savedMock);
      onChange();
    });

  const removeCard = (recId: string) =>
    action.run(async () => {
      const result = await api.removeCard(recId);
      setMessage(t.card.removed(result.stopped_keys.length));
      onChange();
    });

  const revoke = (keyId: string) =>
    action.run(async () => {
      const result = await api.revokeKey(keyId);
      const after = await api.listPayments();
      setHeldAfterRevoke(after.filter((p) => result.held_payment_ids.includes(p.id) && p.state === "held"));
      onChange();
    });

  const cancelHold = (paymentId: string) =>
    action.run(async () => {
      await api.cancelHold(paymentId);
      setHeldAfterRevoke((list) => list?.filter((p) => p.id !== paymentId));
      onChange();
    });

  return (
    <>
      {current ? (
        <BudgetHero view={current} budget={budget} />
      ) : (
        // No rule yet: the two steps in order, with the next one as the only button.
        <section className="hero hero-empty q-light">
          <div className="budget">
            <h2 className="hero-label">{t.rule.noneTitle}</h2>
            <p className="hero-lead">{t.rule.noneLead}</p>
            <ol className="setup-steps">
              <li data-done={card ? "" : undefined}>
                {card ? <Icon name="check" /> : <b>1</b>}
                <span>{card ? t.rule.stepCardDone(maskedAccount(card.masked)) : t.rule.stepCard}</span>
              </li>
              <li>
                <b>2</b>
                <span>{t.rule.stepRule}</span>
              </li>
            </ol>
            {canSetUp ? (
              <Button tone="ink" icon="arrow" onClick={() => setSetupOpen(true)}>
                {t.rule.create}
              </Button>
            ) : (
              <Button tone="ink" icon="wallet" busy={action.busy} onClick={saveCard}>
                {t.card.save}
              </Button>
            )}
          </div>
          <Shape shape="arch" className="hero-shape" />
        </section>
      )}

      <div className="overview-status" data-tone={approvals?.length ? "attention" : unresolved.length ? "review" : "neutral"} role="status">
        <Icon name={approvals?.length ? "ask" : unresolved.length ? "search" : held.length ? "clock" : "check"} />
        <span>{approvals?.length ? t.overview.waiting(approvals.length) : unresolved.length ? t.overview.unresolved(unresolved.length) : held.length ? t.overview.held(held.length) : approvals !== null ? t.overview.clear : t.tabs.approvals}</span>
        <a href={approvals?.length || approvals === null ? "#approvals" : "#history"}>{t.overview.view}<Icon name="arrow" size="sm" /></a>
      </div>
      <div className="cols dashboard-cols">
        <div className="stack">
          {approvals?.map((a) => (
            <RequestCard key={a.id} approval={a} limit={current?.rule.per_order_max_tetri} />
          ))}

          {current && (
            <section className="panel active-rule">
              <header className="panel-head">
                <h2>{t.rule.heading}</h2>
                {canSetUp && (
                  <Button tone="quiet" onClick={() => setSetupOpen(true)}>
                    {t.rule.change}
                  </Button>
                )}
              </header>
              <RuleLimits rule={current.rule} />
              {budget && <BudgetSplit budget={budget} />}
              <ul className="rule-lines">
                {ruleLines(current.rule).filter(line => line.label !== t.rule.total && line.label !== t.rule.perOrder).map((line) => (
                  <li key={line.label}>
                    <span className="line-icon">
                      <Icon name={line.icon} />
                    </span>
                    <span>
                      <small>{line.label}</small>
                      <b>{line.value}</b>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="q-hint">{t.rule.changeNote}</p>
            </section>
          )}
        </div>

        <div className="stack">
          {payments.length > 0 && (
            <section className="activity">
              <header className="sect">
                <h2>{t.recent.heading}</h2>
                <a className="more" href="#history">
                  {t.recent.all} ↗
                </a>
              </header>
              <ul className="rows">
                {payments.slice(0, RECENT).map((p) => (
                  <li key={p.id}>
                    <PaymentRow payment={p} onOpen={() => setOpenPayment(p.id)} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {key && (
            <section className="panel agent-access">
              <header className="panel-head">
                <h2>{t.key.heading}</h2>
                <Chip tone={keyActive ? "positive" : "negative"} icon={keyActive ? "check" : "stop"}>
                  {keyActive ? t.key.active : t.key.revoked}
                </Chip>
              </header>
              <div className="key-row">
                <Glyph icon="key" shape="pebble" color={keyActive ? "var(--q-lime)" : "var(--q-neutral-bg)"} />
                <span>
                  <b>{key.agent_id === "agent_demo" ? t.shoppingAgent : key.agent_id}</b>
                  <small>
                    {keyActive || !key.revoked_at ? t.key.issued(date(current.rule.created_at), methodOf(current.rule.id)) : t.key.revokedAt(date(key.revoked_at))}
                  </small>
                </span>
              </div>
              {keyActive && (
                <Button tone="danger" icon="key" onClick={() => setRevokeOpen(true)}>
                  {t.key.revoke}
                </Button>
              )}
              {heldAfterRevoke &&
                (heldAfterRevoke.length === 0 ? (
                  <p className="q-hint">{t.key.noneHeld}</p>
                ) : (
                  <div className="after-revoke q-rise">
                    <p>{t.key.heldAfterRevoke}</p>
                    <ul>
                      {heldAfterRevoke.map((p) => (
                        <li key={p.id}>
                          <span>
                            {shopName(p.shop_id ?? p.cart?.shop_id ?? "")} · <Money>{gel(p.amount_tetri)}</Money>
                          </span>
                          <Button tone="quiet" busy={action.busy} onClick={() => cancelHold(p.id)}>
                            {t.history.cancelHold}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </section>
          )}

          {(card || current || cards === null) && (
          <section className="panel linked-account q-light">
            <header className="panel-head">
              <h2>{t.card.heading}</h2>
            </header>
            {cards === null ? (
              <Unavailable />
            ) : card ? (
              <>
                <div className="key-row">
                  <img className="account-art" src="/art/qedi/account-linked.svg" width="44" height="44" alt="" />
                  <span>
                    <b className="account-digits">{maskedAccount(card.masked)}</b><small>{t.overview.accountLinked}</small>
                  </span>
                  <Button tone="quiet" onClick={() => setRemoveOpen(true)}>
                    {t.card.remove}
                  </Button>
                </div>
                <p className="q-hint">{t.card.saveNote}</p>
              </>
            ) : (
              <>
                <p>{t.card.none}</p>
                <p className="q-hint">{t.card.saveNote}</p>
                <Button tone="action" icon="wallet" busy={action.busy} onClick={saveCard}>
                  {t.card.save}
                </Button>
              </>
            )}
          </section>
          )}

          {message && <Notice icon="check">{message}</Notice>}
          <ErrorText error={action.error ?? error} />
        </div>
      </div>

      {shown && <PaymentDetail payment={shown} onChange={onChange} onClose={() => setOpenPayment(undefined)} />}

      {setupOpen && (
        <Dialog title={t.setup.heading} className="rule-dialog" onClose={() => setSetupOpen(false)}>
          {(close, guard) => (
            <RuleSetup
              onGuard={guard}
              replaceKeyId={keyActive ? key?.id : undefined}
              onCreated={onChange}
              onCancel={close}
              onDone={() => {
                setHeldAfterRevoke(undefined);
                close();
                onChange();
              }}
            />
          )}
        </Dialog>
      )}

      {revokeOpen && key && (
        <Dialog title={t.key.revokeTitle} className="danger-sheet" onClose={() => setRevokeOpen(false)}>
          {(close) => (
            <>
              <p className="q-hint">{key.agent_id === "agent_demo" ? t.shoppingAgent : key.agent_id}</p>
              <ul className="consequences">
                <li data-tone="negative">
                  <Icon name="stop" />
                  {t.key.revokeStops}
                </li>
                <li data-tone="neutral">
                  <Icon name="unlock" />
                  {t.key.revokeUnsent}
                </li>
                <li data-tone="attention">
                  <Icon name="pause" />
                  {held.length > 0
                    ? t.key.revokeHeld(gel(held.reduce((sum, p) => sum + p.amount_tetri, 0)), held.length)
                    : t.key.revokeNoneHeld}
                </li>
                <li data-tone="neutral">
                  <Icon name="wallet" />
                  {t.key.revokeCard}
                </li>
              </ul>
              <div className="sheet-actions">
                <Button tone="quiet" onClick={close}>
                  {t.cancel}
                </Button>
                <Button
                  tone="danger"
                  className="solid"
                  busy={action.busy}
                  onClick={async () => {
                    await revoke(key.id);
                    close();
                  }}
                >
                  {t.key.revokeConfirm}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      )}

      {removeOpen && card && (
        <Dialog title={t.card.removeTitle} className="danger-sheet" onClose={() => setRemoveOpen(false)}>
          {(close) => (
            <>
              <p className="q-hint mono">{maskedAccount(card.masked)}</p>
              <p>{t.card.removeWarning}</p>
              <div className="sheet-actions">
                <Button tone="quiet" onClick={close}>
                  {t.cancel}
                </Button>
                <Button
                  tone="danger"
                  className="solid"
                  busy={action.busy}
                  onClick={async () => {
                    await removeCard(card.rec_id);
                    close();
                  }}
                >
                  {t.card.removeConfirm}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

/** The cobalt hero from the design system: remaining budget, the period limit and the folded ring. */
function BudgetHero({ view, budget }: { view: RuleView; budget?: BudgetView }) {
  const stopped = view.key?.status !== "active";
  const fill = budget && budget.limit_tetri > 0 ? Math.round((budget.available_tetri / budget.limit_tetri) * 100) : 0;

  return (
    <section className={stopped ? "hero hero-stopped" : "hero"} aria-label={t.budget.remaining}>
      <div className="budget">
        <p className="hero-label">{stopped ? t.budget.stopped : t.budget.remaining}</p>
        {budget && (
          <>
            <p className="amount">
              <CountingMoney tetri={budget.available_tetri} />
            </p>
            <p className="period">
              <i className="ticks" aria-hidden="true" style={{ "--fill": `${fill}%` } as CSSProperties} />
              {t.budget.limit(budget.kind)} <b>{gel(budget.limit_tetri)}</b>
            </p>
            {view.rule.per_order_max_tetri !== undefined && (
              <p className="period per-order">
                {t.budget.perOrder} <b>{gel(view.rule.per_order_max_tetri)}</b>
              </p>
            )}
          </>
        )}
      </div>
      <div className="figure" aria-hidden="true">
        <FoldedRing turn={budget?.available_tetri} />
      </div>
    </section>
  );
}

/** Where the period's budget is: available, reserved (incl. payments still being checked) and spent. */
function BudgetSplit({ budget }: { budget: BudgetView }) {
  const parts =
    budget.held_tetri === undefined
      ? ([
          ["available", budget.available_tetri],
          ["used", budget.spent_tetri],
        ] as const)
      : ([
          ["available", budget.available_tetri],
          ["held", budget.held_tetri],
          ["spent", budget.spent_tetri],
        ] as const);
  return (
    <div className="q-budget-split">
      <div className="q-budget-track" aria-hidden="true">
        {parts.map(([part, n]) => (n > 0 ? <i key={part} data-part={part === "used" ? "spent" : part} style={{ flex: n }} /> : null))}
      </div>
      <div className="q-budget-key">
        {parts.map(([part, n]) => (
          <span key={part} data-part={part === "used" ? "spent" : part}>
            {t.budget.parts[part]} {gel(n)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The peach card that points to a waiting approval (design system: customer review). */
function RequestCard({ approval, limit }: { approval: ApprovalView; limit?: number }) {
  const cart = approval.cart.payload;
  const over = limit !== undefined ? cart.total_tetri - limit : 0;
  return (
    <section className="request q-light q-rise">
      <span className="stamp" aria-hidden="true">
        <Icon name="bag" size="lg" />
      </span>
      <p className="request-head">
        <i className="dot" aria-hidden="true" />
        {t.request.waiting}
      </p>
      <h2>{shopName(cart.shop_id)}</h2>
      <p>
        <b>{gelExact(cart.total_tetri)}</b>
        {over > 0 && ` · ${t.request.over(gelExact(over))}`}
      </p>
      <a className="review" href="#approvals">
        {t.request.review}
        <Icon name="arrow" />
      </a>
    </section>
  );
}
