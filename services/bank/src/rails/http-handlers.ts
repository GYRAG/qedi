// Handlers for the PaymentEngine (payment-engine.ts), which the bank does not run today. The
// handler for the bank's own POST /tbc/callback is tbcCallback in callback.ts.
// They are plain functions so they work with Fastify or anything else, and so rails adds no
// HTTP server of its own:
//
//   POST /tbc/callback                 -> handleTbcCallback(engine, request.body)
//   POST /api/payments/:id/reconcile   -> reconcileByAnalyst(engine, id, request.body, analystId)
//   GET  /api/payments, /api/events    -> engine.getPayment(id), engine.eventsSince(seq), engine.subscribe(fn)
//
// No route may pass a browser's, a model's or a shop's request straight to engine.apply():
// commands come from the authorization core, and the engine re-checks them with it.
import { EngineError } from "./payment-engine";
import type { OperationResult, PaymentEngine } from "./payment-engine";
import { TBC_CALLBACK_SOURCE_IPS } from "./tbc-client";

/**
 * TBC's callback is a POST whose body is {"PaymentId": "..."} and nothing else. It is not
 * authenticated, so it is treated as a hint: the engine fetches the payment from the provider
 * and applies it only if it matches a payment of ours. TBC asks for a 200 in every case.
 */
export async function handleTbcCallback(engine: PaymentEngine, body: unknown): Promise<{ status: 200; body: { ok: true } }> {
  const id = body && typeof body === "object" ? (body as { PaymentId?: unknown }).PaymentId : undefined;
  try {
    await engine.notify(id);
  } catch { /* a failed check changes nothing; reconciliation can run again */ }
  return { status: 200, body: { ok: true } };
}

/** Optional gate for sandbox use: TBC documents the addresses its callbacks come from. */
export function isTbcCallbackSource(remoteAddress: string | undefined): boolean {
  return !!remoteAddress && TBC_CALLBACK_SOURCE_IPS.includes(remoteAddress.replace(/^::ffff:/, ""));
}

/**
 * An analyst resolves a payment in doubt (AGENTS.md: POST /api/payments/:id/reconcile).
 * "held" needs the provider's payment id and is accepted only if the provider's record
 * matches. "declined" is checked against the provider first whenever that is possible.
 * The caller must have authenticated the analyst; `analystId` is recorded with the result.
 */
export async function reconcileByAnalyst(engine: PaymentEngine, paymentId: string,
  body: { outcome?: unknown; tbc_pay_id?: unknown }, analystId: string): Promise<OperationResult> {
  const open = engine.getPayment(paymentId)?.unresolved_operation;
  if (!open) throw new EngineError("OPERATION_RESOLVED");
  if (body.outcome === "declined")
    return engine.resolveByReview(open.operation_id, { outcome: "declined", reviewer: analystId });
  if (body.outcome === "held" && typeof body.tbc_pay_id === "string")
    return engine.reconcile(open.operation_id, { providerPaymentId: body.tbc_pay_id, reviewer: analystId });
  throw new EngineError("INVALID_COMMAND");
}

/** The error body from AGENTS.md: { "error": { "code", "message" } }. */
export function errorBody(error: unknown): { status: number; body: { error: { code: string; message: string } } } {
  if (error instanceof EngineError) {
    const status = error.code === "INVALID_COMMAND" ? 400
      : error.code === "NOT_AUTHORIZED" || error.code === "AUTHORIZATION_MISMATCH" ? 403
      : error.code === "PAYMENT_UNKNOWN" || error.code === "OPERATION_UNKNOWN" ? 404 : 409;
    return { status, body: { error: { code: error.code, message: error.message } } };
  }
  return { status: 500, body: { error: { code: "INTERNAL", message: "internal error" } } };
}
