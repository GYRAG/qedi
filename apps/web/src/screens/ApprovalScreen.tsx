import { useState } from "react";
import type { Decision } from "@qedi/shared";
import { api, ApiError, passkeys, type ApprovalView } from "../api";
import { PasskeyButton, PasskeyFallbackNote } from "../components/Passkey";
import { BigMoney, Button, Chip, ErrorText, Glyph, Icon, Loading, Money, Notice, Shape, useAction, useLoad, useNow } from "../components/ui";
import { gel, time } from "../format";
import { grantHash } from "../hash";
import { assertionOf, explainConfirmError } from "../passkey";
import { reasonLabel, shopName, t } from "../strings";
import { glyphFor, itemCount, type Tone } from "../view";

const SHOWN_ITEMS = 3;

interface Result {
  text: string;
  tone: Tone;
  icon: "check" | "cross" | "stop" | "search" | "clock";
}

function resultOf(decision: Decision, limitTetri: number | undefined): Result {
  if (decision.status === "approved") {
    return { text: t.approvals.approved(limitTetri === undefined ? "—" : gel(limitTetri)), tone: "positive", icon: "check" };
  }
  if (decision.status === "unknown" || decision.status === "pending_approval") {
    return { text: t.approvals.pendingResult, tone: "review", icon: "search" };
  }
  if (decision.reasons.includes("CUSTOMER_DECLINED")) return { text: t.approvals.declinedByYou, tone: "neutral", icon: "cross" };
  return {
    text: t.approvals.declinedByBank(decision.reasons.map(reasonLabel).join(", ")),
    tone: "negative",
    icon: "stop",
  };
}

export function ApprovalScreen({ tick, onChange }: { tick: number; onChange: () => void }) {
  const { data, error } = useLoad(() => Promise.all([api.listApprovals(), api.listRules()]), tick);
  const [results, setResults] = useState<Result[]>([]);
  const [pressed, setPressed] = useState<"approve" | "decline" | undefined>(undefined);
  const action = useAction();

  if (!data) return error ? <ErrorText error={error} /> : <Loading />;
  const [approvals, rules] = data;
  const limit = rules[0]?.rule.per_order_max_tetri;

  const answer = async (a: ApprovalView, approve: boolean) => {
    setPressed(approve ? "approve" : "decline");
    await action.run(async () => {
      // The passkey covers the grant this screen shows, hashed here, not a hash the server sends.
      if (approve && a.grant.amount_tetri !== a.cart.payload.total_tetri) throw new Error(t.approvals.mismatch);
      let result: Result;
      try {
        // A no needs no passkey: it only declines.
        const confirmed = approve ? await passkeys.confirm("approval", await grantHash(a.grant)) : { method: "button" as const };
        if (!confirmed) return; // no passkey routes: the button turns into a plain confirm
        result = resultOf(await api.answerApproval(a.id, { approve, ...assertionOf(confirmed) }), limit);
      } catch (err) {
        // Answered in another tab, or the cart lapsed meanwhile: the bank refuses a second answer.
        if (!(err instanceof ApiError && err.code === "ALREADY_ANSWERED")) throw explainConfirmError(err, passkeys);
        result = { text: t.approvals.alreadyAnswered, tone: "neutral", icon: "clock" };
      }
      setResults((list) => [result, ...list]);
      onChange();
    });
    setPressed(undefined);
  };

  return (
    <div className="narrow approvals-screen">
      {results.map((r, i) => (
        <Notice key={i} tone={r.tone} icon={r.icon}>
          {r.text}
        </Notice>
      ))}

      {approvals.length === 0 && (
        <section className="approval-empty">
          <div className="empty-art" aria-hidden="true"><img src="/art/qedi/approvals-clear.svg" width="144" height="88" alt="" /></div>
          <div className="empty-copy"><h2>{t.approvals.none}</h2><p>{t.approvals.emptyNote}</p>
            <a className="q-button" data-tone="ink" href="#agent">{t.approvals.backToAgent}<Icon name="arrow" /></a>
          </div>
        </section>
      )}

      {approvals.map((a) => (
        <Approval
          key={a.id}
          approval={a}
          limit={limit}
          pressed={action.busy ? pressed : undefined}
          onAnswer={(approve) => answer(a, approve)}
        />
      ))}

      <ErrorText error={action.error ?? error} />
    </div>
  );
}

function Approval({
  approval: a,
  limit,
  pressed,
  onAnswer,
}: {
  approval: ApprovalView;
  limit?: number;
  /** The answer being sent, if any: that button says "მუშავდება…", both stay still and disabled. */
  pressed?: "approve" | "decline";
  onAnswer: (approve: boolean) => void;
}) {
  const now = useNow();
  const [allItems, setAllItems] = useState(false);
  const cart = a.cart.payload;
  const over = limit !== undefined ? cart.total_tetri - limit : 0;
  const minutesLeft = Math.ceil((Date.parse(a.grant.expires_at) - now) / 60_000);
  const expired = minutesLeft <= 0;
  const glyph = glyphFor(cart);
  const items = allItems ? cart.items : cart.items.slice(0, SHOWN_ITEMS);
  const hidden = cart.items.length - items.length;

  return (
    // No entrance motion here: the amount being decided and its buttons never move (design system, Motion).
    <article className="approval">
      <section className="q-payment">
        <div className="q-payment-banner ask-banner">
          <Shape shape="ripple" />
          <div className="q-payment-byline">
            <span className="q-payment-icon">
              <Icon name="clock" />
            </span>
            <span>{t.request.waiting}</span>
            <span className="countdown" data-expired={expired || undefined}>
              {expired ? t.approvals.expired : t.approvals.expiresIn(minutesLeft)}
            </span>
          </div>
          <h3>{shopName(cart.shop_id)}</h3>
          <div className="amount-row">
            <p className="q-payment-amount">
              <BigMoney tetri={cart.total_tetri} />
            </p>
            {over > 0 && <span className="sticker">{t.approvals.overSticker(gel(over))}</span>}
          </div>
          {limit !== undefined && (
            <div className="limitbar">
              <div className="limitbar-track" aria-hidden="true">
                <i style={{ flex: Math.min(limit, cart.total_tetri) }} />
                {over > 0 && <i className="over" style={{ flex: over }} />}
              </div>
              <div className="limitbar-key">
                <span>{t.approvals.limit}</span>
                <span>{gel(limit)}</span>
              </div>
            </div>
          )}
        </div>

        <div className="q-payment-body">
          {a.reasons.length > 0 && (
            <p className="why">
              <b>{t.approvals.why}:</b> {a.reasons.map(reasonLabel).join(", ")}
            </p>
          )}

          <div className="cart-head">
            <Glyph icon={glyph.icon} shape={glyph.shape} color={glyph.color} />
            <span>
              <b>{t.approvals.cart(itemCount(cart))}</b>
              <Chip tone="positive" icon="shield">
                {t.approvals.signed}
              </Chip>
            </span>
          </div>

          <dl className="lines">
            {items.map((item, i) => (
              <div key={`${i}:${item.product_id}`}>
                <dt>
                  {item.name} {item.qty > 1 && <span className="qty">{t.approvals.qty(item.qty)}</span>}
                </dt>
                <dd>{gel(item.qty * item.unit_price_tetri)}</dd>
              </div>
            ))}
            {hidden > 0 && (
              <div>
                <dt>
                  <button type="button" className="more" onClick={() => setAllItems(true)}>
                    {t.approvals.moreItems(hidden)}
                    <Icon name="chev" size="sm" />
                  </button>
                </dt>
                <dd>{gel(cart.items.slice(SHOWN_ITEMS).reduce((s, i) => s + i.qty * i.unit_price_tetri, 0))}</dd>
              </div>
            )}
            <div>
              <dt>{t.approvals.delivery}</dt>
              <dd>{cart.fees_tetri === 0 ? t.approvals.free : gel(cart.fees_tetri)}</dd>
            </div>
            <div className="total">
              <dt>{t.approvals.total}</dt>
              <dd>
                <Money>{gel(cart.total_tetri)}</Money>
              </dd>
            </div>
          </dl>

          <div className="scope">
            <h4>{t.approvals.scopeHeading}</h4>
            <ul>
              <li>
                <Icon name="cart" size="sm" />
                {t.approvals.scopeCart(shopName(cart.shop_id), gel(cart.total_tetri))}
              </li>
              <li>
                <Icon name="check" size="sm" />
                {t.approvals.scopeOnce}
              </li>
              <li>
                <Icon name="clock" size="sm" />
                {t.approvals.scopeUntil(time(a.grant.expires_at))}
              </li>
              {limit !== undefined && (
                <li>
                  <Icon name="lock" size="sm" />
                  {t.approvals.scopeLimit(gel(limit))}
                </li>
              )}
            </ul>
          </div>
        </div>
      </section>

      <div className="actionbar">
        <PasskeyFallbackNote />
        <div className="actionbar-buttons">
          <Button tone="quiet" busy={pressed === "decline"} disabled={!!pressed} onClick={() => onAnswer(false)}>
            {t.approvals.decline}
          </Button>
          <PasskeyButton busy={pressed === "approve"} disabled={expired || !!pressed} onClick={() => onAnswer(true)} />
        </div>
        <p className="fine">{t.approvals.declineNote}</p>
      </div>
    </article>
  );
}
