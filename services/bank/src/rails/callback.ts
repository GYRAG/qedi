// The handler for POST /tbc/callback on the bank's own payments (AGENTS.md section 2: the bank
// mounts the route, rails implements the handler). Not mounted yet: see README.md.
//
// TBC's callback is a POST whose body is {"PaymentId": "..."} and nothing else. It is not
// authenticated, so it is only a hint that something changed: the provider's record is fetched
// and applied only when it names one of our payments in doubt, with the same amount and
// currency. Repeats, late notifications and junk change nothing. TBC asks for a 200 in every case.
import type { Bank } from "../bank";
import { judgeHold } from "./rail";
import type { TbcRail } from "./rail";

export interface CallbackDeps {
  rail: Pick<TbcRail, "details">;
  bank: Pick<Bank, "listPayments" | "reconcile">;
  /** How long to wait for a hold that is still being sent to get its own answer first. */
  waitMs?: number;
}

const OK = { ok: true } as const;

export async function tbcCallback(deps: CallbackDeps, body: unknown): Promise<{ ok: true }> {
  const id = body && typeof body === "object" ? (body as { PaymentId?: unknown }).PaymentId : undefined;
  if (typeof id !== "string") return OK;
  try {
    const record = await deps.rail.details(id);
    if (!record?.payment_id) return OK;
    const find = () => deps.bank.listPayments().find(p => p.id === record.payment_id);
    let payment = find();
    // The callback can overtake the answer to our own hold request. That answer goes first.
    const until = Date.now() + (deps.waitMs ?? 20_000);
    while (payment?.state === "submitting" && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 100));
      payment = find();
    }
    // Only a payment in doubt is settled by a notification.
    if (payment?.state !== "unknown") return OK;
    const verdict = judgeHold(record, { payment_id: payment.id, amount_tetri: payment.amount_tetri });
    if (verdict.outcome === "held") deps.bank.reconcile(payment.id, { outcome: "held", tbc_pay_id: verdict.tbc_pay_id });
    else if (verdict.outcome === "declined") deps.bank.reconcile(payment.id, { outcome: "declined" });
  } catch { /* a failed check changes nothing; the payment stays in doubt for an analyst */ }
  return OK;
}
