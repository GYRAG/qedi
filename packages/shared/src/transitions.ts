import type { PaymentState } from "./types";

export const TRANSITIONS: Record<"new" | PaymentState, readonly PaymentState[]> = {
  new: ["pending_approval", "reserved", "declined"],
  pending_approval: ["reserved", "declined"],
  reserved: ["submitting", "released"],
  submitting: ["held", "declined", "unknown", "awaiting_bank_confirmation", "settled"],
  unknown: ["held", "declined", "awaiting_bank_confirmation", "settled"],
  awaiting_bank_confirmation: ["settled", "declined", "unknown"],
  settled: [],
  held: ["captured", "released"],
  captured: ["refunded"],
  refunded: ["refunded"],
  released: [],
  declined: [],
};

export function canTransition(from: PaymentState | "new", to: PaymentState): boolean {
  return TRANSITIONS[from].includes(to);
}
