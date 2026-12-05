import type { KeyObject } from "node:crypto";
import { AGENT_ID, type Cart, type PaymentRequest, type Signed } from "@qedi/shared";
import { sign } from "@qedi/shared/node";

/**
 * Builds the agent-signed payment request for a shop-signed cart.
 * The idempotency key comes from the cart id, so paying the same cart twice sends the same key
 * and the bank returns the first Decision instead of charging again.
 */
export function signedPaymentRequest(cart: Signed<Cart>, privateKey: KeyObject, now = new Date()): Signed<PaymentRequest> {
  const req: PaymentRequest = { cart, idempotency_key: `idem_${cart.payload.id}`, agent_id: AGENT_ID, ts: now.toISOString() };
  return sign("qedi/payment-request/v1", req, AGENT_ID, privateKey);
}
