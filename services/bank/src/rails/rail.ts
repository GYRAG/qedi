// The bank's Rail port (../ports.ts) on top of the provider adapter: TbcClient against the local
// simulator (TBC_MODE=mock, the default) or a mentor-confirmed test host (TBC_MODE=sandbox).
// A rule funded by a linked account ("tbc_account") goes to a second provider, the account
// simulator, with the account id and no card reference. That provider exists in mock mode only.
//
// Stateless on purpose. The bank owns authorization, the reservation, the payment state machine,
// receipts and the audit log; this file only turns one provider call into one of three answers:
//   - the provider's own record shows what was asked for  -> a definite "yes"
//   - the provider definitely refused, or nothing was sent -> "declined"
//   - anything else                                        -> a throw, which the bank records as
//     "unknown": the reservation stays and nothing is sent again.
// One call here is at most one provider submission. Nothing is retried.
import { isTetri } from "@qedi/shared";
import type { HoldResult, Rail } from "../ports";
import { createAccountProvider, createProvider } from "./provider-config";
import { ProviderDeclined, ProviderUncertain } from "./provider";
import type { Provider, ProviderPayment, ProviderStatus } from "./provider";

type HoldInput = Parameters<Rail["executeHold"]>[0];

/** The provider's own record of one payment, in the bank's units and names. */
export interface RailRecord {
  tbc_pay_id: string;
  /** Our pay_… id as the provider echoes it (TBC `extra2`). Undefined when it echoes none. */
  payment_id: string | undefined;
  status: ProviderStatus;
  currency: string;
  amount_tetri: number;       // the hold
  captured_tetri: number;
  returned_tetri: number;     // cumulative
  pre_auth: boolean | undefined;
  card_masked: string | undefined;
}

/** A capture or a cancel. `declined` means it definitely did not happen; a throw means unknown. */
export type ChangeResult = { outcome: "done"; record: RailRecord } | { outcome: "declined"; reason: string };

export interface ChangeInput {
  payment_id: string;         // pay_…
  tbc_pay_id: string;         // from the hold's HoldResult
  amount_tetri: number;
}

const PROVIDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const declined = (reason: string): ChangeResult => ({ outcome: "declined", reason });

export class TbcRail implements Rail {
  readonly label: Rail["label"];
  private readonly provider: Provider;
  private readonly accounts: Provider | undefined;

  /** `provider` charges saved cards. `accounts`, when given, holds money on linked accounts. */
  constructor(provider: Provider, accounts?: Provider) {
    this.provider = provider;
    this.accounts = accounts;
    this.label = provider.info.label;
  }

  /** Pre-authorise the amount on the saved card. "held" only when the provider's answer is that exact hold. */
  async executeHold(p: HoldInput): Promise<HoldResult> {
    // Nothing is sent for funding this rail cannot charge or for an amount that is not whole tetri.
    const source = this.source(p.funding);
    if (!source || !isTetri(p.amount_tetri) || p.amount_tetri === 0) return { outcome: "declined" };
    let record: ProviderPayment;
    try {
      record = await source.provider.hold({
        paymentId: p.payment_id, amountTetri: p.amount_tetri, currency: "GEL", fundingRef: source.ref,
      });
    } catch (error) {
      if (error instanceof ProviderDeclined) return { outcome: "declined" };
      throw error;            // uncertain, or anything unexpected: the bank records "unknown"
    }
    if (!PROVIDER_ID.test(record.providerPaymentId)) throw new ProviderUncertain("bad_provider_payment_id");
    if (record.currency !== "GEL" || record.amountTetri !== p.amount_tetri) throw new ProviderUncertain("hold_amount_mismatch");
    if (record.status === "held" && record.preAuth !== false) return { outcome: "held", tbc_pay_id: record.providerPaymentId };
    if (record.status === "failed" || record.status === "expired") return { outcome: "declined" };
    // Still processing, or charged without the pre-authorisation we asked for: not ours to call.
    throw new ProviderUncertain(`hold_status:${record.status}`);
  }

  // The three methods below are not on the Rail port yet: ports.ts is the bank's file. They follow
  // the same mapping as executeHold, ready for capture, cancel, refunds, /tbc/callback and
  // reconcile. README.md lists the lines the port needs.

  /** Complete a hold for `amount_tetri` (may be less than the hold; the provider returns the rest). */
  async capture(p: ChangeInput): Promise<ChangeResult> {
    const before = await this.readOwn(p);
    if (typeof before === "string") return declined(before);
    if (before.status !== "held") return declined(`not_submitted:provider_status:${before.status}`);
    if (p.amount_tetri > before.amount_tetri) return declined("not_submitted:amount_exceeds_hold");
    try {
      await this.providerOf(p.tbc_pay_id).capture(p.tbc_pay_id, p.amount_tetri);
    } catch (error) {
      if (error instanceof ProviderDeclined) return declined(error.code);
      throw error;
    }
    const after = await this.readBack(p.tbc_pay_id);
    if (after.status !== "succeeded" || after.captured_tetri !== p.amount_tetri) throw new ProviderUncertain("capture_not_confirmed");
    return { outcome: "done", record: after };
  }

  /**
   * Release a hold (the full amount: TBC cannot partially cancel a pre-authorisation) or refund a
   * captured payment (up to captured minus returned). Confirmed only by the returned amount.
   */
  async cancel(p: ChangeInput): Promise<ChangeResult> {
    const before = await this.readOwn(p);
    if (typeof before === "string") return declined(before);
    const release = before.status === "held";
    if (release) {
      if (p.amount_tetri !== before.amount_tetri) return declined("not_submitted:release_must_be_full");
    } else if (before.status === "succeeded" || before.status === "partially_returned") {
      if (p.amount_tetri > before.captured_tetri - before.returned_tetri) return declined("not_submitted:amount_exceeds_refundable");
    } else {
      return declined(`not_submitted:provider_status:${before.status}`);
    }
    try {
      await this.providerOf(p.tbc_pay_id).cancel(p.tbc_pay_id, p.amount_tetri);
    } catch (error) {
      if (error instanceof ProviderDeclined) return declined(error.code);
      throw error;
    }
    const after = await this.readBack(p.tbc_pay_id);
    const settled = release ? after.status === "returned" : after.status === "returned" || after.status === "partially_returned";
    if (!settled || after.returned_tetri !== before.returned_tetri + p.amount_tetri) throw new ProviderUncertain("cancel_not_confirmed");
    return { outcome: "done", record: after };
  }

  /** The provider's record for one of its payment ids. Undefined when it has none. Throws when it cannot be read. */
  async details(tbc_pay_id: string): Promise<RailRecord | undefined> {
    if (typeof tbc_pay_id !== "string" || !PROVIDER_ID.test(tbc_pay_id)) return undefined;
    const record = await this.providerOf(tbc_pay_id).details(tbc_pay_id);
    if (!record) return undefined;
    if (record.providerPaymentId !== tbc_pay_id) throw new ProviderUncertain("provider_payment_id_mismatch");
    return recordOf(record);
  }

  /** Which provider takes the money for this funding, and by which reference. Undefined: none here can. */
  private source(funding: HoldInput["funding"]): { provider: Provider; ref: string } | undefined {
    if (funding.kind === "tbc_saved_card") return { provider: this.provider, ref: funding.rec_id };
    // A linked account: the account id is the whole reference. No card and no recId is involved.
    if (funding.kind === "tbc_account" && this.accounts) return { provider: this.accounts, ref: funding.account_id };
    return undefined;
  }

  /** The provider that issued this id: the account provider for its own holds, the card provider otherwise. */
  private providerOf(tbc_pay_id: string): Provider {
    return this.accounts?.owns?.(tbc_pay_id) ? this.accounts : this.provider;
  }

  /** Before a change is sent: the record must exist and must not name another payment. A string is why nothing was sent. */
  private async readOwn(p: ChangeInput): Promise<RailRecord | string> {
    if (!isTetri(p.amount_tetri) || p.amount_tetri === 0) return "not_submitted:invalid_amount";
    let record: RailRecord | undefined;
    try {
      record = await this.details(p.tbc_pay_id);
    } catch {
      return "not_submitted:provider_record_unavailable";
    }
    if (!record) return "not_submitted:no_provider_record";
    // The bank recorded tbc_pay_id from its own hold. An echoed reference must still agree with it.
    if (record.payment_id !== undefined && record.payment_id !== p.payment_id) return "not_submitted:reference_mismatch";
    if (record.currency !== "GEL") return "not_submitted:currency_mismatch";
    return record;
  }

  /** After a change was sent: without the provider's record the outcome is not known. */
  private async readBack(tbc_pay_id: string): Promise<RailRecord> {
    const record = await this.details(tbc_pay_id);
    if (!record) throw new ProviderUncertain("verification_unavailable");
    return record;
  }
}

/**
 * What a provider record proves about the hold of one bank payment in doubt. For /tbc/callback
 * and analyst reconcile: the record must name our payment, with the same amount and currency.
 */
export function judgeHold(record: RailRecord, expected: { payment_id: string; amount_tetri: number }):
  HoldResult | { outcome: "open"; reason: string } {
  const open = (reason: string) => ({ outcome: "open" as const, reason });
  if (record.payment_id !== expected.payment_id) return open("reference_mismatch");
  if (record.currency !== "GEL") return open("currency_mismatch");
  if (record.amount_tetri !== expected.amount_tetri) return open("amount_mismatch");
  if (record.status === "held" && record.pre_auth !== false) return { outcome: "held", tbc_pay_id: record.tbc_pay_id };
  if (record.status === "failed" || record.status === "expired") return { outcome: "declined" };
  return open(`provider_status:${record.status}`);
}

/**
 * The rail the bank service should start with: chosen by TBC_MODE, the local simulator by default.
 * In mock mode it also takes "tbc_account" funding, on the account simulator.
 */
export function createRail(env: Record<string, string | undefined> = process.env): TbcRail {
  return new TbcRail(createProvider(env), createAccountProvider(env));
}

function recordOf(p: ProviderPayment): RailRecord {
  return {
    tbc_pay_id: p.providerPaymentId, payment_id: p.merchantReference, status: p.status, currency: p.currency,
    amount_tetri: p.amountTetri, captured_tetri: p.confirmedTetri, returned_tetri: p.returnedTetri,
    pre_auth: p.preAuth, card_masked: p.cardMask,
  };
}
