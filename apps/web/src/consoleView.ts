// The bank console's view of the audit log: pure functions, tested without a browser.
// The console shows what the bank decided; it never decides anything itself.

import type { AuditEvent, PaymentState, ReasonCode } from "@qedi/shared";
import { gel } from "./format";
import { consoleText, reasonLabel, shopName, stateText } from "./strings";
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
      if (!d.to && (typeof d.capture === "string" || typeof d.cancel === "string")) {
        const operation = typeof d.capture === "string" ? "capture" : "cancel";
        const outcome = String(d[operation]);
        return { title: consoleText.events.operations[operation], facts: [...facts, consoleText.events.operationStates[outcome] ?? outcome], reasons, tone: "review", rail };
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
      return { title: k.flagged, facts: typeof d.reason === "string" ? [...facts, d.reason] : facts, reasons: [], tone: "attention" };
    case "approval.answered":
      return { title: d.approve === true ? k.approvalYes : k.approvalNo, facts, reasons, tone: "neutral" };
    default:
      return { title: k.kind[e.kind], facts, reasons, tone: "neutral" };
  }
}

/** Shops flagged now, by the latest flag or unflag event for each, with the flag's reason. */
export function flaggedShops(events: AuditEvent[]): { shop_id: string; at: string; reason?: string }[] {
  const latest = new Map<string, AuditEvent>();
  for (const e of events) if (e.kind === "filter.flagged" || e.kind === "shop.unflagged") latest.set(e.subject_id, e);
  return [...latest.values()]
    .filter((e) => e.kind === "filter.flagged")
    .map((e) => ({ shop_id: e.subject_id, at: e.at, reason: typeof e.data?.reason === "string" ? e.data.reason : undefined }));
}
