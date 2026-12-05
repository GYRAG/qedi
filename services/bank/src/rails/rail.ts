import type { Rail, HoldResult } from "../ports";
import { ProviderDeclined, ProviderUncertain, type Provider } from "./provider";

/** Stateless bridge. The bank owns authorization, reservations, states, receipts and audit. */
export class TbcRail implements Rail {
  readonly label: Rail["label"];
  constructor(private readonly provider: Provider) { this.label = provider.info.label; }

  async executeHold(p: Parameters<Rail["executeHold"]>[0]): Promise<HoldResult> {
    if (p.funding.kind !== "tbc_saved_card") return { outcome: "declined" };
    let acknowledgement;
    try {
      acknowledgement = await this.provider.hold({
        paymentId: p.payment_id, amountTetri: p.amount_tetri, currency: "GEL", fundingRef: p.funding.rec_id,
      });
    } catch (error) {
      // Only a proven refusal of THIS dispatch can free the reservation. Reads never can.
      if (error instanceof ProviderDeclined) return { outcome: "declined" };
      throw error;
    }
    const evidence = await this.provider.details(acknowledgement.providerPaymentId);
    if (!evidence || evidence.providerPaymentId !== acknowledgement.providerPaymentId
      || evidence.merchantReference !== p.payment_id || evidence.currency !== "GEL"
      || evidence.amountTetri !== p.amount_tetri || evidence.confirmedTetri !== 0 || evidence.returnedTetri !== 0)
      throw new ProviderUncertain("hold_evidence_mismatch");
    if (evidence.status === "held" && evidence.preAuth === true)
      return { outcome: "held", tbc_pay_id: evidence.providerPaymentId };
    if (evidence.status === "failed" || evidence.status === "expired") return { outcome: "declined" };
    throw new ProviderUncertain("hold_not_final");
  }
}
