// Authority port: the boundary between the payment engine (rails, owner C) and the bank's
// authorization core (services/bank, owner B: keys, rules, budgets, reservations, approvals,
// refund confirmations, receipts).
//
// The engine never takes a caller's word that something is authorized. Before it records an
// operation it asks this port, and it compares the answer field by field with the command.
// A command that carries `authorized: true` or an invented approval id changes nothing:
// those fields are not read, and the authority has no matching reservation.
//
// Ownership (one ledger per fact):
//   core  -> budgets, reservations, who may capture / release / refund, receipts, audit log
//   rails -> provider payment facts: held / captured / refunded amounts, payment state,
//            operation journal, reconciliation
// The core learns every outcome through onOperation and derives its budget entries from it.
//
// Transaction contract: all three methods are synchronous and are called INSIDE the engine's
// open `BEGIN IMMEDIATE` transaction, on the same SQLite connection. Implementations must not
// begin, commit or roll back a transaction and must not do I/O. Their writes commit atomically
// with the engine's own rows, which is what makes "re-check the key in the transaction that
// marks the payment submitting" and "restore budget once per provider event" hold.

export interface HoldGrant {
  paymentId: string;            // pay_…: the authorized attempt
  customerId: string;
  keyId: string;
  cartId: string;
  cartHash: string;             // sha256Hex(canonical(cart)): the exact cart version
  merchantId: string;           // shop id
  currency: "GEL";
  amountTetri: number;          // exact total including delivery
  expiresAt: string;            // ISO 8601; the cart's expiry
  approvalId?: string;          // set when a one-time customer exception covers this exact cart
  /** Saved-card reference for the provider. Server-side only; rails never stores or logs it. */
  fundingRef: string;
}

export interface Refusal { ok: false; reasons: string[] }

export interface OperationEvent {
  operationId: string;
  paymentId: string;
  action: "hold" | "capture" | "release" | "refund";
  amountTetri: number;                              // the amount this operation asked for
  status: "accepted" | "declined" | "unknown";      // unknown: keep the reservation, do not retry
  paymentState: "submitting" | "unknown" | "held" | "captured" | "released" | "refunded" | "declined";
  heldTetri: number;
  capturedTetri: number;
  refundedTetri: number;
  providerMode: "mock" | "sandbox";
  providerPaymentRef: string | null;
  detail: string | null;                            // decline code or the reason it is uncertain
  source: string;                                   // provider_response | reconcile | callback | analyst_review | recovery
  at: string;
}

export interface PaymentAuthority {
  /**
   * Re-check, now: the reservation exists and is unconsumed, the key is active, the rule and
   * cart have not expired. On success mark the reservation as being submitted and return the
   * exact attempt. A refusal may persist its own consequence (for example releasing the
   * reservation of a revoked key): the engine commits before it reports the refusal.
   */
  claimHold(query: { paymentId: string; operationId: string; now: string }):
    { ok: true; grant: HoldGrant } | Refusal;

  /**
   * capture: the core's policy (for example a delivery event). release: customer cancel or
   * key revoke. refund: an analyst-confirmed decision bound to this payment and amount.
   * A model's recommendation alone must never satisfy this.
   */
  claimFollowUp(query: {
    action: "capture" | "release" | "refund";
    paymentId: string; operationId: string; amountTetri: number; now: string;
  }): { ok: true } | Refusal;

  /** Exactly once per status change of an operation, atomically with the engine's own update. */
  onOperation(event: OperationEvent): void;
}
