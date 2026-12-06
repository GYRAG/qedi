import type { CSSProperties } from "react";
import type { Rule } from "@qedi/shared";
import { gelExact } from "../format";
import type { ActiveLimit, Binding, Comparison, Offer } from "../offers";
import { shopName, t } from "../strings";
import { RingPiece } from "./FoldedRing";
import { Icon } from "./ui";

const bindingText = (b: Binding) => (b.kind === "period" ? t.offers.binding.period(b.period) : t.offers.binding[b.kind]);
const pct = (part: number, whole: number) => `${Math.max(0, Math.min(100, (part / whole) * 100)).toFixed(2)}%`;

/**
 * The agent's offers in one table under the limit the bank checks: basket, delivery and total in aligned columns,
 * and beside each total why it fits or what it needs. New offers rise in as the agent gets them.
 */
export function OfferComparison({ comparison, overLimit, id }: { comparison: Comparison; overLimit?: Rule["over_limit"]; id: string }) {
  const { limit, offers } = comparison;
  const scale = Math.max(limit?.limit_tetri ?? 0, ...offers.map((o) => o.cart.total_tetri)) || 1;
  return (
    <section className="offers" aria-labelledby={id}>
      {limit && (
        <div className="offers-limit">
          <RingPiece piece="offersArc" className="offers-arc" />
          <span className="offers-limit-label">{t.offers.limit}</span>
          <strong className="offers-limit-amount">{gelExact(limit.limit_tetri)}</strong>
          <span className="offers-limit-note">
            {bindingText(limit.binding)}
            {limit.budget_left_tetri !== undefined && (
              <>
                <br />
                {t.offers.budgetLeft(gelExact(limit.budget_left_tetri))}
              </>
            )}
          </span>
        </div>
      )}

      <div className="offers-body">
        <h3 id={id}>{t.offers.heading}</h3>
        <table className="offers-table">
          <thead>
            <tr>
              <th scope="col">{t.offers.columns.shop}</th>
              <th scope="col">{t.offers.columns.basket}</th>
              <th scope="col">{t.offers.columns.delivery}</th>
              <th scope="col">{t.offers.columns.total}</th>
            </tr>
          </thead>
          {offers.map((offer) => (
            <OfferRows key={offer.cart.id} offer={offer} limit={limit} overLimit={overLimit} scale={scale} />
          ))}
        </table>
      </div>
    </section>
  );
}

function OfferRows({ offer, limit, overLimit, scale }: { offer: Offer; limit?: ActiveLimit; overLimit?: Rule["over_limit"]; scale: number }) {
  const { cart } = offer;
  const fit = !limit ? undefined : offer.fits ? "fits" : overLimit === "decline" ? "refused" : "over";
  const within = limit ? Math.min(cart.total_tetri, limit.limit_tetri) : cart.total_tetri;
  const meter = {
    "--within": pct(within, scale),
    "--over": pct(cart.total_tetri - within, scale),
    "--limit": pct(limit?.limit_tetri ?? 0, scale),
  } as CSSProperties;
  return (
    <tbody className="offer" data-fit={fit} data-chosen={offer.chosen || undefined}>
      <tr>
        <th scope="row">
          <span className="offer-shop">{shopName(cart.shop_id)}</span>
          {offer.chosen && (
            <span className="offer-chosen">
              <Icon name="check" size="sm" />
              {t.offers.chosen}
            </span>
          )}
        </th>
        <td>{gelExact(offer.basket_tetri)}</td>
        <td>{cart.fees_tetri === 0 ? t.approvals.free : gelExact(cart.fees_tetri)}</td>
        <td className="offer-total">{gelExact(cart.total_tetri)}</td>
      </tr>
      {limit && (
        <tr className="offer-verdict">
          <td colSpan={4}>
            <div>
              <span className="offer-meter" style={meter} aria-hidden="true">
                <i />
                <i className="over" />
                <b />
              </span>
              <span className="offer-verdict-text">
                <Icon name={offer.fits ? "check" : "alert"} size="sm" />
                <span>
                  {offer.fits
                    ? offer.diff_tetri === 0
                      ? t.offers.exactly
                      : t.offers.fits(gelExact(offer.diff_tetri))
                    : t.offers.over(gelExact(offer.diff_tetri))}
                  {!offer.fits && overLimit && (
                    <>
                      {" · "}
                      <b>{overLimit === "ask" ? t.offers.ask : t.offers.decline}</b>
                    </>
                  )}
                </span>
              </span>
            </div>
          </td>
        </tr>
      )}
    </tbody>
  );
}
