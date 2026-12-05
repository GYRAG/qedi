// Terminal text for one live task: the technical event lines and the closing summary.
// Kept apart from run.mts so the offline tests can run it on a real result object.
import type { LiveEvent } from '../../services/agent/src/live-agent.mts';
import type { LiveTaskResult } from './session.mts';

const gel = (tetri: unknown) => typeof tetri === 'number' ? `${(tetri / 100).toFixed(2)} ₾` : '?';
const brief = (value: unknown) => { const text = JSON.stringify(value) ?? ''; return text.length > 260 ? `${text.slice(0, 257)}...` : text; };
const list = (value: unknown) => Array.isArray(value) ? value.join(', ') : '';

/** One line per event: what the model called, what came back, what the bank decided. */
export function eventLine(event: LiveEvent): string {
  const d = event.data;
  const n = String(event.seq).padStart(3);
  if (d.kind === 'model_turn') return `${n}  model  ${d.tool_calls?.length ? `calls ${list(d.tool_calls)}` : `writes the answer (${d.stop_reason ?? 'no stop reason'})`}   [${d.served_by ?? '?'}; tokens in ${d.input_tokens}, out ${d.output_tokens}]`;
  if (d.kind === 'tool_result') return `${n}  tool   ${d.tool} ${brief(d.input)} -> ${d.is_error ? 'ERROR ' : ''}${brief(d.result)}`;
  if (d.kind === 'payment_decision') return `${n}  BANK   decision ${String(d.status).toUpperCase()}${d.reasons?.length ? ` [${list(d.reasons)}]` : ''} for ${d.shop_id}, ${gel(d.total_tetri)}, payment ${d.payment_id ?? 'id unknown'}`;
  if (d.kind === 'payment_status') return `${n}  BANK   payment state ${String(d.state).toUpperCase()} (read by ${d.by})`;
  return `${n}  ${event.type}  ${event.text}`;
}

/** The closing summary: the Georgian answer for the customer first, then the bank's facts. */
export function summaryLines(result: LiveTaskResult, savedTo: string): string[] {
  const r = result.response;
  const lines = [
    `\n=== პასუხი მომხმარებელს (${r.reply.source === 'model' ? 'მოდელის ტექსტი' : 'host-ის ტექსტი, მოდელს პასუხი არ დაუწერია'}) ===`,
    r.reply.text,
    `ბანკის ჩანაწერით: ${r.reply.verified_text}`,
    '\n=== გადახდა (ბანკის ჩანაწერებიდან) ===',
  ];
  for (const d of r.declined) lines.push(`declined: payment ${d.payment_id ?? 'id unknown'}, ${d.shop_id}, goods ${gel(d.goods_tetri)} + delivery ${gel(d.delivery_fee_tetri)} = ${gel(d.total_tetri)}, reasons [${list(d.reasons)}], sent to the provider: ${d.sent_to_provider ? `YES, provider state ${d.provider_state}` : 'no'}, hold requests at the simulator at that moment: ${d.simulator_hold_requests_when_decided ?? '?'}`);
  if (r.payment) lines.push(`payment_id: ${r.payment.payment_id ?? 'unknown (the bank\'s answer was lost)'}`,
    `state: ${r.payment.state} | final amount: ${gel(r.payment.amount_tetri)} (${r.payment.amount_tetri} tetri) | shop: ${r.payment.shop_id} | cart: ${r.payment.cart_id}`);
  else lines.push('no payment was accepted by the bank');
  if (r.receipt) lines.push(r.receipt.verified
    ? `receipt: VERIFIED id=${r.receipt.receipt_id} for ${r.receipt.payment_id} | signature ${r.receipt.checks.signature_valid} | matches stored payment ${r.receipt.checks.matches_stored_payment} | inclusion proof ${r.receipt.checks.inclusion_valid} | altered amount rejected ${r.receipt.checks.tamper_rejected}`
    : `receipt: NOT VERIFIED ${brief(r.receipt.checks ?? r.receipt.error)}`);
  else lines.push('receipt: none (a receipt is issued only for a captured payment)');
  lines.push('\n=== სიმულატორი (LOCAL SIMULATOR, no real money) ===',
    `hold requests received: ${r.simulator.hold_requests_received} | captures: ${r.simulator.captures} | cancels: ${r.simulator.cancels} | all requests: ${r.simulator.requests_total}`,
    '\n=== მოდელი ===',
    `${r.model.live ? 'LIVE Anthropic API' : 'MOCK scripted model, not Claude'} | requested: ${r.model.requested} | served by: ${r.model.served_by.join(', ') || 'no answer received'}`,
    `model calls: ${r.usage.model_calls}/${r.limits.model_calls} | tool calls: ${r.usage.tool_calls}/${r.limits.tool_calls} | tokens in ${r.usage.input_tokens}/${r.limits.input_tokens}, out ${r.usage.output_tokens}/${r.limits.output_tokens}`,
    `outcome: ${r.outcome} | JSON: ${savedTo}`);
  if (r.stopped.reason !== 'completed') lines.push(`\nLive mode stopped early: ${r.stopped.reason}${r.stopped.code ? ` (${r.stopped.code})` : ''}${r.stopped.message ? `\n${r.stopped.message}` : ''}`);
  return lines;
}
