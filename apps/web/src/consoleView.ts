// The bank console's view of the audit log: pure functions, tested without a browser.
// The console shows what the bank decided; it never decides anything itself.

import type { AuditEvent, DisputeDecision, PaymentState, ReasonCode } from "@qedi/shared";
import { gel } from "./format";
import { consoleText, disputeText, reasonLabel, shopName, stateText } from "./strings";
import { paymentStatus, type StatusView, type Tone } from "./view";

/** Keeps the newest `max` events, oldest first, each once (the bank replays recent events on reconnect). */
export function addEvent(list: AuditEvent[], event: AuditEvent, max = 200): AuditEvent[] {
  if (list.some((e) => e.id === event.id)) return list;
  const next = [...list, event].sort((a, b) => a.at.localeCompare(b.at));
  return next.length > max ? next.slice(next.length - max) : next;
}

const isState = (value: unknown): value is PaymentState => typeof value === "string" && Object.hasOwn(stateText, value);
const stateName = (value: unknown) =>
  value === "pending_approval"
    ? consoleText.states.pending_approval
    : isState(value)
      ? stateText[value].label
      : value === "new"
        ? consoleText.events.new
        : String(value ?? "?");

/** A payment's status chip as the console says it: about the customer, not to them. */
export function consoleStatus(p: Parameters<typeof paymentStatus>[0]): StatusView {
  const view = paymentStatus(p);
  if (view.key === "pending_approval") return { ...view, label: consoleText.states.pending_approval };
  if (view.key === "declined-you") return { ...view, label: consoleText.states.declinedByCustomer };
  return view;
}

export const consoleReason = (code: ReasonCode): string => consoleText.reasons[code] ?? reasonLabel(code);

/**
 * The shop-data filter's reason ("rules: instruction_to_agent in shop_c (cheese_imeruli_1kg, coffee_250g)") in Georgian:
 * what it found, in which listings, and which layer found it. Anything else shows as the bank wrote it.
 */
export function flagReasonText(reason: string): string {
  const m = /^(rules|model): (\w+) in \S+ \((.+)\)$/.exec(reason);
  const f = consoleText.flagged;
  if (!m) return reason;
  const [, by, kind, products] = m as unknown as [string, "rules" | "model", string, string];
  return [f.kinds[kind as keyof typeof f.kinds] ?? kind, products, f.by[by]].join(" · ");
}

export interface EventView {
  title: string;
  /** Short facts from the event's allowlisted data: amount, shop, rail, from → to. */
  facts: string[];
  reasons: string[];
  tone: Tone;
  /** The TBC/simulator label, when the event is a call to the rail. */
  rail?: string;
}

export function eventView(e: AuditEvent): EventView {
  const d = e.data ?? {};
  const facts: string[] = [];
  if (typeof d.shop_id === "string") facts.push(shopName(d.shop_id));
  if (typeof d.amount_tetri === "number") facts.push(gel(d.amount_tetri));
  const reasons = (e.reasons ?? []).map(consoleReason);
  const rail = d.rail === "TBC" ? "TBC" : d.rail === "simulator" ? consoleText.simulator : undefined;
  const k = consoleText.events;

  switch (e.kind) {
    case "payment.state": {
      if (d.error === "ILLEGAL_TRANSITION") return { title: k.illegal(stateName(d.from), stateName(d.to)), facts, reasons, tone: "negative" };
      if (d.place_order === "failed") return { title: k.orderFailed, facts, reasons, tone: "attention" };
      // A capture, cancel or refund at TBC: logged as sent before the call, and again if TBC refused or didn't answer.
      for (const change of HOLD_CHANGES) {
        const step = d[change];
        if (step === "sending" || step === "declined" || step === "unknown") {
          const why = typeof d.reason === "string" ? [...facts, d.reason] : facts;
          return { title: k.hold[change][step], facts: why, reasons, tone: step === "sending" ? "neutral" : step === "declined" ? "negative" : "review", rail };
        }
      }
      const to = d.to as PaymentState;
      const tone: Tone = to === "unknown" ? "review" : to === "declined" ? "negative" : to === "pending_approval" ? "attention" : "neutral";
      return { title: `${stateName(d.from)} → ${stateName(d.to)}`, facts, reasons, tone, rail };
    }
    case "payment.decided": {
      const declined = d.state === "declined";
      return { title: declined ? k.declined : k.decided(stateName(d.state)), facts, reasons, tone: declined ? "negative" : d.state === "pending_approval" ? "attention" : "positive" };
    }
    case "filter.flagged":
      return { title: k.flagged, facts: typeof d.reason === "string" ? [...facts, flagReasonText(d.reason)] : facts, reasons: [], tone: "attention" };
    case "approval.answered":
      return { title: d.approve === true ? k.approvalYes : k.approvalNo, facts, reasons, tone: "neutral" };
    case "dispute.recommended":
    case "dispute.confirmed": {
      const outcome = isOutcome(d.outcome) ? disputeText.outcome[d.outcome] : String(d.outcome ?? "?");
      const about = typeof d.payment_id === "string" ? [...facts, d.payment_id] : facts;
      if (e.kind === "dispute.recommended") return { title: k.disputeRecommended(outcome), facts: about, reasons, tone: "attention" };
      return d.status === "rejected"
        ? { title: k.disputeRejected, facts: about, reasons, tone: "neutral" }
        : { title: k.disputeConfirmed(outcome), facts: about, reasons, tone: "positive" };
    }
    case "seal.written":
      return typeof d.from_seq === "number" && typeof d.to_seq === "number"
        ? { title: k.sealWritten(d.from_seq, d.to_seq), facts, reasons, tone: "positive" }
        : { title: k.kind[e.kind], facts, reasons, tone: "positive" };
    case "task.set":
      return { title: k.kind[e.kind], facts: typeof d.max_tetri === "number" ? [...facts, gel(d.max_tetri)] : facts, reasons, tone: "neutral" };
    default:
      return { title: k.kind[e.kind], facts, reasons, tone: "neutral" };
  }
}

const HOLD_CHANGES = ["capture", "cancel", "refund"] as const;

const isOutcome = (value: unknown): value is DisputeDecision["outcome"] => typeof value === "string" && Object.hasOwn(disputeText.outcome, value);

/** Confirming moves money only for these two: the hold is cancelled or the capture refunded at TBC. */
export const refundsOnConfirm = (outcome: DisputeDecision["outcome"]): boolean => outcome === "shop_refunds" || outcome === "operator_error";

/** Open disputes first (they wait for an analyst), each group newest first as the bank lists them. */
export function splitDisputes<T extends Pick<DisputeDecision, "status">>(disputes: T[]): { open: T[]; closed: T[] } {
  return { open: disputes.filter((d) => d.status === "recommended"), closed: disputes.filter((d) => d.status !== "recommended") };
}
