import type { PaymentState } from "./types";

export const TRANSITIONS: Record<"new" | PaymentState, readonly PaymentState[]> = {
  new: ["pending_approval", "reserved", "declined"],
  pending_approval: ["reserved", "declined"],
  reserved: ["submitting", "released"],
  submitting: ["held", "declined", "unknown"],
  unknown: ["held", "declined"],
  held: ["captured", "released"],
  captured: ["refunded"],
  refunded: ["refunded"],
  released: [],
  declined: [],
};

export function canTransition(from: PaymentState | "new", to: PaymentState): boolean {
  return TRANSITIONS[from].includes(to);
}
