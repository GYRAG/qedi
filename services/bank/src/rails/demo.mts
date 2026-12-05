import { DatabaseSync } from "node:sqlite";
import { PaymentEngine, type Command } from "./payment-engine.mts";
import { MockRail } from "./mock-rail.mts";

const bank = new DatabaseSync(":memory:");
const provider = new DatabaseSync(":memory:");
const rail = new MockRail(provider);
const engine = new PaymentEngine(bank, rail);
const hold: Command = { paymentId: "pay_demo", cartId: "cart_demo", merchantId: "shop_a",
  operationId: "demo_hold", action: "hold", currency: "GEL", amountTetri: 9600 };
try {
  console.log("LOCAL SIMULATOR | GEL | integer tetri");
  rail.next = "drop";
  console.table([
    await engine.apply(hold),
    await engine.apply(hold),
    await engine.reconcile(hold.operationId),
    await engine.apply({ ...hold, action: "capture", operationId: "demo_capture" }),
    await engine.apply({ ...hold, action: "refund", operationId: "demo_refund" })
  ]);
  console.log("Provider calls (hold, capture, refund):", rail.calls);
} finally {
  bank.close();
  provider.close();
}
