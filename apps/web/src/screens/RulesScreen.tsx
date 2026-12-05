import { useState } from "react";
import { api, type ApprovalView, type PaymentView, type RuleView } from "../api";
import { Button, Chip, Dialog, ErrorText, Glyph, Icon, Loading, Money, Notice, Shape, useAction, useLoad } from "../components/ui";
import { date, gel } from "../format";
import { shopName, t } from "../strings";
import { budgetView, ruleLines } from "../view";
import { RuleSetup } from "./RuleSetup";

export function RulesScreen({ tick, onChange }: { tick: number; onChange: () => void }) {
  const { data, error } = useLoad(
    () => Promise.all([api.listCards(), api.listRules(), api.listApprovals(), api.listPayments()]),
    tick,
  );
  const [setupOpen, setSetupOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [heldAfterRevoke, setHeldAfterRevoke] = useState<PaymentView[] | undefined>(undefined);
  const action = useAction();

  if (!data) return error ? <ErrorText error={error} /> : <Loading />;
  const [cards, rules, approvals, payments] = data;
  const card = cards[0];
  const current = rules[0];
  const key = current?.key;
  const keyActive = key?.status === "active";
  const held = payments.filter((p) => p.state === "held");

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
        <BudgetHero view={current} />
      ) : (
        <section className="hero hero-empty">
          <div className="hero-copy">
            <p className="hero-label">{t.rule.none}</p>
            {card && (
              <Button tone="ink" icon="arrow" onClick={() => setSetupOpen(true)}>
                {t.rule.create}
              </Button>
            )}
          </div>
          <div className="hero-art" aria-hidden="true">
            <Shape shape="arch" className="art-a" />
            <Shape shape="pebble" className="art-b" />
          </div>
        </section>
      )}

      <div className="cols">
        <div className="stack">
          {approvals.map((a) => (
            <RequestCard key={a.id} approval={a} limit={current?.rule.per_order_max_tetri} />
          ))}

          {current && (
            <section className="panel">
              <header className="panel-head">
                <h2>{t.rule.heading}</h2>
                {card && (
                  <Button tone="quiet" onClick={() => setSetupOpen(true)}>
                    {t.rule.change}
                  </Button>
                )}
              </header>
              <ul className="rule-lines">
                {ruleLines(current.rule).map((line) => (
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
          {key && (
            <section className="panel">
              <header className="panel-head">
                <h2>{t.key.heading}</h2>
                <Chip tone={keyActive ? "positive" : "negative"} icon={keyActive ? "check" : "stop"}>
                  {keyActive ? t.key.active : t.key.revoked}
                </Chip>
              </header>
              <div className="key-row">
                <Glyph icon="key" shape="pebble" color={keyActive ? "var(--q-lime)" : "var(--q-neutral-bg)"} />
                <span>
                  <b className="mono">{key.agent_id}</b>
                  <small>
                    {keyActive || !key.revoked_at ? t.key.issued(date(current.rule.created_at)) : t.key.revokedAt(date(key.revoked_at))}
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
                            {shopName(p.cart.payload.shop_id)} · <Money>{gel(p.amount_tetri)}</Money>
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

          <section className="panel">
            <header className="panel-head">
              <h2>{t.card.heading}</h2>
            </header>
            {card ? (
              <>
                <div className="key-row">
                  <Glyph icon="card" shape="ticket" color="var(--q-peach)" />
                  <span>
                    <b className="mono">{card.masked}</b>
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
                <Button tone="action" icon="card" busy={action.busy} onClick={saveCard}>
                  {t.card.save}
                </Button>
              </>
            )}
          </section>

          {message && <Notice icon="check">{message}</Notice>}
          <ErrorText error={action.error ?? error} />
        </div>
      </div>

      {setupOpen && (
        <Dialog title={t.setup.heading} onClose={() => setSetupOpen(false)}>
          {(close) => (
            <RuleSetup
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
              <p className="q-hint mono">{key.agent_id}</p>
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
                  <Icon name="card" />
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
              <p className="q-hint mono">{card.masked}</p>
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

/** The cobalt hero: what the agent can still spend, and where the rest of the budget is. */
function BudgetHero({ view }: { view: RuleView }) {
  const budget = budgetView(view);
  const stopped = view.key?.status !== "active";
  const parts = budget
    ? ([
        ["available", budget.available_tetri],
        ["held", budget.held_tetri ?? 0],
        ["spent", budget.spent_tetri],
      ] as const)
    : [];

  return (
    <section className={stopped ? "hero hero-stopped" : "hero"} aria-label={t.budget.canSpend}>
      <div className="hero-copy">
        <p className="hero-label">{stopped ? t.budget.stopped : t.budget.canSpend}</p>
        {budget && (
          <>
            <p className="hero-amount">
              <Money>{gel(budget.available_tetri)}</Money>
            </p>
            <div className="split" role="img" aria-label={parts.map(([part, n]) => `${t.budget.parts[part]} ${gel(n)}`).join(", ")}>
              <div className="split-track">
                {parts.map(([part, n]) => (n > 0 ? <i key={part} data-part={part} style={{ flex: n }} /> : null))}
              </div>
              <div className="split-key">
                {parts.map(([part, n]) =>
                  part === "held" && budget.held_tetri === undefined ? null : (
                    <span key={part} data-part={part}>
                      {t.budget.parts[part]} {gel(n)}
                    </span>
                  ),
                )}
              </div>
            </div>
            <p className="hero-period">{t.budget.limit(budget.kind, gel(budget.limit_tetri))}</p>
          </>
        )}
      </div>
      <div className="hero-art" aria-hidden="true">
        <Shape shape="arch" className="art-a" />
        <Shape shape="pebble" className="art-b" />
        <Shape shape="ripple" className="art-c" />
      </div>
    </section>
  );
}

/** The peach card that points to a waiting approval. */
function RequestCard({ approval, limit }: { approval: ApprovalView; limit?: number }) {
  const cart = approval.cart.payload;
  const over = limit !== undefined ? cart.total_tetri - limit : 0;
  return (
    <section className="request q-rise">
      <span className="stamp" aria-hidden="true">
        <Icon name="bag" size="lg" />
      </span>
      <p className="request-head">
        <i className="dot" aria-hidden="true" />
        {t.request.waiting}
      </p>
      <h2>{shopName(cart.shop_id)}</h2>
      <p>{over > 0 ? t.request.over(gel(cart.total_tetri), gel(over)) : gel(cart.total_tetri)}</p>
      <a className="q-button request-go" href="#approvals">
        {t.request.review}
        <Icon name="arrow" />
      </a>
    </section>
  );
}
