import type { SealCheck } from "./api/types";

/** A check of a held receipt must never certify the later capture receipt, even if it arrives late. */
export function receiptCheckFor(receiptId: string | undefined, checked?: { receiptId: string; result: SealCheck }) {
  return receiptId && checked?.receiptId === receiptId ? checked.result : undefined;
}
