import { sign, type Cart, type Signed } from "./shared-shim.js";

export const AGENT_ID = "agent_demo";

export interface PaymentRequest {
  cart: Signed<Cart>;
  idempotency_key: string;
  agent_id: string;
  ts: string;
}

/**
 * Builds the agent-signed payment request for a shop-signed cart.
 * The idempotency key is derived from the cart id, so paying the same cart twice sends the same key
 * and the bank returns the first Decision instead of charging again.
 */
export function signedPaymentRequest(cart: Signed<Cart>, now = new Date()): Signed<PaymentRequest> {
  const req: PaymentRequest = {
    cart,
    idempotency_key: `idem_${cart.payload.id}`,
    agent_id: AGENT_ID,
    ts: now.toISOString(),
  };
  return sign("qedi/payment-request/v1", req, AGENT_ID);
}
