// Provider port: what the rail needs from a payment provider. Two exist: TBC Checkout for a saved
// card (tbc-client.ts) and the account simulator for a linked account (account-simulator.ts).
// Shaped after what TBC Checkout documents (https://developers.tbcbank.ge/llms.txt,
// read 2026-12-05) so the simulator cannot promise more than the bank does:
//   - a payment is addressed by the provider's own id (TBC `payId`), never by ours;
//   - no idempotency key and no lookup by our id are documented;
//   - a callback carries only the provider id, so details must be fetched and matched.
// All amounts are integer tetri. Conversion to the provider's format happens inside the adapter.

export type ProviderMode = "mock" | "sandbox";

export interface ProviderInfo {
  mode: ProviderMode;
  /** What the console shows next to every provider call. */
  label: "simulator" | "TBC";
  /** True only for the local simulator. TBC Checkout documents no lookup by merchant id. */
  lookupByMerchantReference: boolean;
}

/** Normalised from TBC's `status`. */
export type ProviderStatus =
  | "created" | "processing"
  | "held"                    // WaitingConfirm: pre-authorised, funds blocked
  | "succeeded"               // Succeeded: charged (after completion, when pre-authorised)
  | "failed" | "expired"
  | "completion_processing" | "cancel_processing"
  | "returned" | "partially_returned";

/** The provider's own record of one payment, as returned by "get payment details". */
export interface ProviderPayment {
  providerPaymentId: string;
  status: ProviderStatus;
  currency: string;
  amountTetri: number;        // transaction amount (the hold)
  confirmedTetri: number;     // captured so far
  returnedTetri: number;      // returned so far, cumulative
  preAuth: boolean | undefined;
  /** Our `pay_…` id echoed by the provider (TBC `extra2`). Undefined when not echoed. */
  merchantReference: string | undefined;
  resultCode: string | undefined;
  cardMask: string | undefined;
}

export interface HoldRequest {
  paymentId: string;          // our pay_… id; sent as merchantPaymentId and extra2
  amountTetri: number;
  currency: "GEL";
  /**
   * What to charge: the saved-card reference (TBC recId) for the card provider, the account id
   * for the account provider. Server-side only: never logged, stored or shown by rails.
   */
  fundingRef: string;
}

export interface Provider {
  readonly info: ProviderInfo;
  /** Pre-authorise (block) the amount. One call is one submission; never retried here. */
  hold(request: HoldRequest): Promise<ProviderPayment>;
  /** Complete a pre-authorisation for `amountTetri` (may be less than the hold). */
  capture(providerPaymentId: string, amountTetri: number): Promise<void>;
  /** Cancel: releases an uncaptured hold (full amount) or refunds a captured payment. */
  cancel(providerPaymentId: string, amountTetri: number): Promise<void>;
  /** Authoritative record for one provider payment id. Undefined when the provider has none. */
  details(providerPaymentId: string): Promise<ProviderPayment | undefined>;
  /** True when this provider issued the id. Lets one rail carry a card and an account provider. */
  owns?(providerPaymentId: string): boolean;
  /** Simulator only. Absent on the TBC adapter, so a lost hold response stays unknown there. */
  findByMerchantReference?(paymentId: string): Promise<ProviderPayment | undefined>;
}

/** The provider definitely refused: nothing was charged or changed by this call. */
export class ProviderDeclined extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`provider declined: ${code}`);
    this.name = "ProviderDeclined";
    this.code = code;
  }
}

/** The call may have reached the provider, but its outcome is not known. Never retry blindly. */
export class ProviderUncertain extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`provider outcome uncertain: ${reason}`);
    this.name = "ProviderUncertain";
    this.reason = reason;
  }
}
