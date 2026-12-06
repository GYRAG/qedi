import type { Cart, Rule } from "@qedi/shared";
import type { PaymentView } from "../api/types";
import { RingPiece } from "./FoldedRing";
import { BigMoney, Icon, Money } from "./ui";
import { gel, gelExact } from "../format";
import { categoryName, shopName, t } from "../strings";
import { paymentStatus } from "../view";

/** Stable order identity and amount; only the state marker changes when the bank reports capture. */
export function PaymentBanner({ payment }: { payment: PaymentView }) {
  const status = paymentStatus(payment);
  return <div className="q-payment-banner payment-summary" data-state={status.key}>
    <RingPiece piece="bannerArc" className="banner-arc" />
    <div className="q-payment-byline" role="status" aria-live="polite" aria-atomic="true">
      <span className="q-payment-icon payment-mark"><Icon name={status.icon} /></span>
      <span>{status.label}</span>
    </div>
    <div className="payment-identity">
      <h3>{shopName(payment.shop_id ?? payment.cart?.shop_id ?? "")}</h3>
      <span className="rail"><Icon name="wallet" size="sm" />{t.history.rail(payment.rail)}</span>
    </div>
    <p className="q-payment-amount"><BigMoney tetri={payment.amount_tetri} /></p>
  </div>;
}

/** The signed cart's item prices and delivery stay visible before and after delivery. */
export function CartBreakdown({ cart }: { cart: Cart }) {
  return <dl className="lines payment-basket" aria-label={t.history.cart}>
    {cart.items.map((item, i) => <div key={`${i}:${item.product_id}`}>
      <dt><span>{item.name}</span> <span className="qty">{t.approvals.qty(item.qty)}</span></dt>
      <dd><Money>{gelExact(item.qty * item.unit_price_tetri)}</Money></dd>
    </div>)}
    <div><dt>{t.approvals.delivery}</dt><dd>{cart.fees_tetri === 0 ? t.approvals.free : <Money>{gelExact(cart.fees_tetri)}</Money>}</dd></div>
    <div className="total"><dt>{t.approvals.total}</dt><dd><Money>{gelExact(cart.total_tetri)}</Money></dd></div>
  </dl>;
}

/** The two independent limits from the structured rule, and what the bank does past them, without changing the bank summary. */
export function RuleLimits({ rule }: { rule: Rule }) {
  if (rule.total_budget_tetri === undefined && rule.per_order_max_tetri === undefined) return null;
  return <dl className="rule-limits">
    {rule.total_budget_tetri !== undefined && <div className="rule-allowance"><dt>{t.setup.allowance}</dt><dd><Money>{gel(rule.total_budget_tetri)}</Money></dd><span>{rule.categories.map(c => categoryName[c]).join(" · ")}</span></div>}
    {rule.per_order_max_tetri !== undefined && <div className="rule-order-cap"><dt>{t.rule.perOrder}</dt><dd><Money>{gel(rule.per_order_max_tetri)}</Money><small>{t.setup.maximum}</small></dd><span>{t.rule.perOrderNote}</span></div>}
    <div className={rule.over_limit === "ask" ? "rule-over q-light" : "rule-over"} data-over={rule.over_limit}><dt>{t.rule.overLimit}</dt><dd>{t.rule.overLimitValue[rule.over_limit]}</dd></div>
  </dl>;
}
