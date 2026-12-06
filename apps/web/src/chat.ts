// The agent chat's transcript, built from the agent's server-sent events (POST /agent/chat).
// Pure functions, so the transcript logic is tested without a browser.

import type { Decision, PaymentState, ReasonCode } from "@qedi/shared";
import type { ChatEvent } from "./api/types";

export type ChatItem =
  | { kind: "step"; text: string; data?: unknown } // data: the tool call or result the agent reported, for the offers view
  | { kind: "decision"; decision: Decision }
  | { kind: "answer"; text: string }
  | { kind: "error"; text: string };

/** running: events still arriving; done: the agent answered; failed: it said it couldn't; cut: the stream ended early. */
export type TurnState = "running" | "done" | "failed" | "cut";

export interface ChatTurn {
  id: number;
  requestId?: string;
  message: string;
  items: ChatItem[];
  state: TurnState;
}

const STATUSES: ReadonlySet<string> = new Set(["approved", "pending_approval", "declined", "unknown"]);

/** The bank's Decision carried in a `decision` event, if it really is one. */
export function decisionOf(data: unknown): Decision | undefined {
  const d = data as Partial<Decision> | null;
  if (!d || typeof d.payment_id !== "string" || !STATUSES.has(d.status as string) || !Array.isArray(d.reasons)) return undefined;
  return {
    payment_id: d.payment_id,
    status: d.status as Decision["status"],
    reasons: d.reasons.filter((r): r is ReasonCode => typeof r === "string"),
    ...(typeof d.approval_id === "string" ? { approval_id: d.approval_id } : {}),
  };
}

export function isChatEvent(value: unknown): value is ChatEvent {
  const e = value as Partial<ChatEvent> | null;
  return !!e && ["step", "decision", "done", "error"].includes(e.type as string) && typeof e.text === "string";
}

export function applyEvent(turn: ChatTurn, event: ChatEvent): ChatTurn {
  if (turn.state !== "running") return turn; // nothing counts after the turn ended
  switch (event.type) {
    case "step":
      return { ...turn, items: [...turn.items, { kind: "step", text: event.text, ...(event.data !== undefined ? { data: event.data } : {}) }] };
    case "decision": {
      // The Decision, not the agent's sentence: its reasons are shown in Georgian, and it links to the payment.
      const decision = decisionOf(event.data);
      const item: ChatItem = decision ? { kind: "decision", decision } : { kind: "step", text: event.text };
      return { ...turn, items: [...turn.items, item] };
    }
    case "done":
      return { ...turn, state: "done", items: event.text ? [...turn.items, { kind: "answer", text: event.text }] : turn.items };
    case "error":
      return { ...turn, state: "failed", items: [...turn.items, { kind: "error", text: event.text }] };
  }
}

/** The stream is over. A turn that never got `done` or `error` was cut off. */
export const endTurn = (turn: ChatTurn): ChatTurn => (turn.state === "running" ? { ...turn, state: "cut" } : turn);

/** Payments in this transcript that the bank hasn't settled for the agent yet: don't let the customer think they failed. */
export const openDecisions = (turns: ChatTurn[]): Decision[] =>
  turns.flatMap((turn) =>
    turn.items.flatMap((item) =>
      item.kind === "decision" && (item.decision.status === "unknown" || item.decision.status === "pending_approval") ? [item.decision] : [],
    ),
  );

/**
 * Whether the payment has moved on from where the decision left it, so the chat shows where it stands now.
 * A decline lands in `declined`, or in `released` when the key was revoked between the reservation and sending.
 */
export function movedOn(status: Decision["status"], state: PaymentState): boolean {
  switch (status) {
    case "approved":
      return state !== "held";
    case "declined":
      return state !== "declined" && state !== "released";
    default:
      return state !== status;
  }
}
