import type { PaymentView, RuleView } from "../api/types";
import type { ChatTurn } from "../chat";
import { Money, Icon, Status } from "./ui";
import { gel } from "../format";
import { t } from "../strings";
import { budgetView, paymentStatus } from "../view";

/** Replayed text is historical. These facts come from the current bank payment and matching rule. */
export function RepeatOutcome({ turn, payments, rules }: { turn: ChatTurn; payments: PaymentView[]; rules: RuleView[] }) {
  const decision = [...turn.items].reverse().find(item => item.kind === "decision");
  const payment = decision?.kind === "decision" ? payments.find(p => p.id === decision.decision.payment_id) : undefined;
  if (!payment) return null;
  const rule = rules.find(r => r.rule.id === payment.rule_id);
  const budget = rule && budgetView(rule);
  const receipt = [...payment.receipts].sort((a,b) => a.payload.seq - b.payload.seq).at(-1)?.payload;
  return <section className="repeat-outcome" aria-label={t.chat.samePayment}>
    <div className="repeat-heading"><Icon name="return" /><strong>{t.chat.samePayment}</strong></div>
    <Status status={paymentStatus(payment)} />
    <p className="order-reference">{t.chat.orderReference} <span className="mono">{payment.id.slice(-8)}</span>{receipt && <> · {t.history.receiptNo(receipt.seq)}</>}</p>
    {budget && <p className="repeat-budget"><span>{t.budget.remaining}</span><Money>{gel(budget.available_tetri)}</Money></p>}
    <a className="more" href={`#history/${encodeURIComponent(payment.id)}`}>{receipt ? t.chat.receipt : t.chat.openPayment}<Icon name="arrow" size="sm" /></a>
  </section>;
}

/** Only emphasis is formatted; all model content stays escaped React text, never HTML. */
export function AnswerText({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*)/g).map((part,i) => part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2,-2)}</strong> : part)}</>;
}
