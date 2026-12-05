import assert from "node:assert/strict";
import test from "node:test";
import { canTransition } from "./transitions";
import { PAYMENT_STATES } from "./types";

test("only the documented payment transitions are allowed", () => {
  const allowed = [
    "new>pending_approval", "new>reserved", "new>declined",
    "pending_approval>reserved", "pending_approval>declined",
    "reserved>submitting", "reserved>released",
    "submitting>held", "submitting>declined", "submitting>unknown",
    "unknown>held", "unknown>declined",
    "submitting>awaiting_bank_confirmation", "submitting>settled",
    "unknown>awaiting_bank_confirmation", "unknown>settled",
    "awaiting_bank_confirmation>settled", "awaiting_bank_confirmation>declined", "awaiting_bank_confirmation>unknown",
    "held>captured", "held>released",
    "captured>refunded", "refunded>refunded",
  ];
  for (const from of ["new", ...PAYMENT_STATES] as const) {
    for (const to of PAYMENT_STATES) {
      const pair = `${from}>${to}`;
      assert.equal(canTransition(from, to), allowed.includes(pair), pair);
    }
  }
  assert.equal(canTransition("released", "captured"), false);
});
