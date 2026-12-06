import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf, sign, type DeliveryEvent } from "@qedi/shared/node";
import { recommend, type DisputeCase, type DisputeFacts, type ExplainDispute } from "./disputes";
import { T0, fakeChain, item, setup } from "./test-helpers";

type Setup = ReturnType<typeof setup>;
// MOCK: the shop's delivery events are simulated in the demo too. Real: a courier's record.
const deliver = (s: Setup, payment_id: string, kind: DeliveryEvent["kind"]) =>
  s.bank.shopEvent(sign("qedi/delivery/v1", { payment_id, shop_id: "shop_a", kind, at: T0.toISOString() }, "shop_a", s.keys.shop.privateKey));
const buy = async (s: Setup, delivery?: DeliveryEvent["kind"]) => {
  const { payment_id } = await s.pay(s.request(s.makeCart([item("food", 500)])));
  if (delivery) await deliver(s, payment_id, delivery);
  return payment_id;
};
const stateOf = (s: Setup, id: string) => s.bank.paymentStatus(s.key_id, id).state;
const left = (s: Setup) => s.bank.limits(s.key_id).remaining.period_tetri;

test("the dispute table: the records, then the rule, then the delivery; anything unclear or missing goes to a person", () => {
  const clear: DisputeFacts = { signatures_ok: true, seal: "matches", outside_rule: [], approved: false, deliveries: ["delivered"] };
  const rows: [Partial<DisputeFacts>, string][] = [
    [{}, "customer_purchase"],
    [{ seal: "pending" }, "customer_purchase"], // not sealed yet: the bank's signatures vouch for the receipts
    [{ signatures_ok: false }, "human_review"],
    [{ seal: "mismatch" }, "human_review"],
    [{ seal: "unreadable" }, "human_review"],
    [{ seal: "mismatch", outside_rule: ["SHOP_NOT_ALLOWED"] }, "human_review"], // a changed record comes first
    [{ outside_rule: ["SHOP_NOT_ALLOWED"] }, "operator_error"],
    [{ outside_rule: ["CATEGORY_NOT_ALLOWED"], deliveries: ["failed"] }, "operator_error"],
    [{ outside_rule: ["OVER_PER_ORDER"], approved: true }, "customer_purchase"],
    [{ outside_rule: ["OVER_PER_ORDER", "DELIVERY_MISMATCH"], approved: true }, "operator_error"], // no approval covers a hard reason
    [{ deliveries: ["failed"] }, "shop_refunds"],
    [{ deliveries: ["wrong_item"] }, "shop_refunds"],
    [{ deliveries: ["delivered", "wrong_item"] }, "shop_refunds"],
    [{ deliveries: ["delivered", "failed"] }, "human_review"], // contradictory
    [{ deliveries: [] }, "human_review"],                      // missing
  ];
  for (const [over, want] of rows) assert.equal(recommend({ ...clear, ...over }).outcome, want, JSON.stringify(over));
  assert.match(recommend({ ...clear, outside_rule: ["OVER_PER_ORDER", "DELIVERY_MISMATCH"], approved: true }).why, /\(DELIVERY_MISMATCH\)/);
});

test("never delivered: a shop refund is recommended, and the hold is cancelled only when an analyst confirms, once", async () => {
  const s = setup();
  const payment_id = await buy(s, "failed");
  await assert.rejects(s.bank.fileDispute({ payment_id, text: " " }), { code: "INVALID_REQUEST" });
  await assert.rejects(s.bank.fileDispute({ payment_id: "pay_none", text: "x" }), { code: "NOT_FOUND" });

  const d = await s.bank.fileDispute({ payment_id, text: " Never delivered " });
  assert.match(d.id, /^disp_/);
  assert.deepEqual([d.payment_id, d.outcome, d.status], [payment_id, "shop_refunds", "recommended"]);
  assert.match(d.reasoning, /failed.*aren't sealed/); // no chain here
  const [p] = s.bank.listPayments();
  const [r] = s.bank.listRules();
  assert.deepEqual(d.evidence.slice(0, 4), [r.rule.id, `rule_hash:${r.rule_hash}`, p.cart!.id, `cart_hash:${hashOf(p.cart)}`]);
  assert.ok(p.receipts.every(x => d.evidence.includes(x.payload.id)));
  assert.match(d.evidence.at(-1)!, /^delivery:failed:/);
  await assert.rejects(s.bank.fileDispute({ payment_id, text: "again" }), { code: "DISPUTE_EXISTS" });
  assert.deepEqual([stateOf(s, payment_id), left(s), s.rail.changes], ["held", 29_500, []]); // a recommendation moves nothing
  assert.deepEqual(s.bank.listDisputes().map(x => [x.id, x.text, x.status]), [[d.id, "Never delivered", "recommended"]]);

  assert.deepEqual(await s.bank.confirmDispute(d.id, { confirm: true }), { ...d, status: "confirmed" });
  assert.deepEqual([stateOf(s, payment_id), left(s), s.rail.changes], ["released", 30_000, [`cancel:${payment_id}`]]);
  await assert.rejects(s.bank.confirmDispute(d.id, { confirm: true }), { code: "DISPUTE_CLOSED" });
  assert.equal(s.rail.changes.length, 1);
  assert.deepEqual(s.bank.recentEvents().filter(e => e.subject_id === d.id).map(e => [e.kind, e.data?.outcome, e.data?.status]),
    [["dispute.recommended", "shop_refunds", undefined], ["dispute.confirmed", "shop_refunds", "confirmed"]]);
});

test("no delivery event goes to a person; confirming that, or rejecting a refund, moves no money", async () => {
  const s = setup();
  const a = await buy(s);
  const d = await s.bank.fileDispute({ payment_id: a, text: "Never arrived" });
  assert.equal(d.outcome, "human_review");
  assert.equal((await s.bank.confirmDispute(d.id, { confirm: true })).status, "confirmed");

  const b = await buy(s, "failed");
  const e = await s.bank.fileDispute({ payment_id: b, text: "Never arrived" });
  assert.equal((await s.bank.confirmDispute(e.id, { confirm: false })).status, "rejected");
  await assert.rejects(s.bank.confirmDispute(e.id, { confirm: true }), { code: "DISPUTE_CLOSED" });
  assert.deepEqual([stateOf(s, a), stateOf(s, b), s.rail.changes], ["held", "held", []]);

  const declined = await s.pay(s.request(s.makeCart([item("electronics", 500)])));
  await assert.rejects(s.bank.fileDispute({ payment_id: declined.payment_id, text: "x" }), { code: "NOT_DISPUTABLE" });
});

test("wrong item after delivery: the capture is refunded in full, once, and its period and category budgets come back", async () => {
  const s = setup({ rule: { category_budgets_tetri: { food: 2_000 } } });
  const payment_id = await buy(s, "delivered");
  await deliver(s, payment_id, "wrong_item");
  const d = await s.bank.fileDispute({ payment_id, text: "They sent the wrong milk" });
  assert.deepEqual([stateOf(s, payment_id), d.outcome], ["captured", "shop_refunds"]);
  assert.deepEqual(s.bank.limits(s.key_id).remaining.categories_tetri, { food: 1_500 });

  s.rail.change = "declined";
  await assert.rejects(s.bank.confirmDispute(d.id, { confirm: true }), { code: "RAIL_DECLINED" });
  assert.equal(s.bank.listDisputes()[0].status, "recommended"); // still open: the analyst can try again
  s.rail.change = "throw"; // refunded at TBC, but the answer is lost: TBC's record shows it
  assert.equal((await s.bank.confirmDispute(d.id, { confirm: true })).status, "confirmed");

  const [p] = s.bank.listPayments();
  assert.deepEqual([p.state, p.refunded_tetri, p.receipts.at(-1)!.payload.refunded_tetri], ["refunded", 500, 500]);
  assert.deepEqual(s.bank.limits(s.key_id).remaining, { period_tetri: 30_000, period_kind: "month", categories_tetri: { food: 2_000 } });
  assert.deepEqual(s.rail.changes, [`capture:${payment_id}`, `cancel:${payment_id}`, `cancel:${payment_id}`]);
  await assert.rejects(s.bank.confirmDispute(d.id, { confirm: true }), { code: "DISPUTE_CLOSED" });
  assert.equal(s.rail.changes.length, 3);
});

test("an approved over-limit cart is the customer's purchase; an approval for another cart covers nothing", async () => {
  const s = setup({ rule: { over_limit: "ask", per_order_max_tetri: 10_000 } });
  const approved = async () => {
    const asked = await s.pay(s.request(s.makeCart([item("food", 10_400)])));
    await s.bank.answerApproval(asked.approval_id!, { approve: true });
    return { payment_id: asked.payment_id, approval_id: asked.approval_id! };
  };
  const a = await approved();
  await deliver(s, a.payment_id, "delivered");
  const d = await s.bank.fileDispute({ payment_id: a.payment_id, text: "Too expensive" });
  assert.deepEqual([d.outcome, d.evidence.includes(a.approval_id)], ["customer_purchase", true]);
  assert.match(d.reasoning, /customer approved/);

  const b = await approved();
  s.deps.db.prepare("UPDATE approvals SET grant_json = json_set(grant_json, '$.cart_hash', 'another') WHERE id = ?").run(b.approval_id);
  const e = await s.bank.fileDispute({ payment_id: b.payment_id, text: "I never approved this" });
  assert.deepEqual([e.outcome, e.evidence.includes(b.approval_id)], ["operator_error", false]);
  assert.match(e.reasoning, /\(OVER_PER_ORDER\)/);
  await s.bank.confirmDispute(e.id, { confirm: true });
  assert.equal(stateOf(s, b.payment_id), "released");
});

test("an unreadable seal, a receipt removed from a sealed batch or an edited receipt goes to a person", async () => {
  const chain = fakeChain();
  const s = setup({ chain });
  const [a, b, c] = [await buy(s, "failed"), await buy(s, "failed"), await buy(s, "failed")];
  await s.bank.sealNow();

  const intact = await s.bank.fileDispute({ payment_id: a, text: "Never delivered" });
  assert.deepEqual([intact.outcome, intact.evidence.at(-1)], ["shop_refunds", "solana_tx:tx_1"]);
  assert.doesNotMatch(intact.reasoning, /aren't sealed/);

  const read = chain.read;
  chain.read = async () => { throw new Error("devnet unreachable"); };
  assert.match((await s.bank.fileDispute({ payment_id: b, text: "x" })).reasoning, /Couldn't read the Solana seal/);
  chain.read = read;

  s.deps.db.prepare("DELETE FROM receipts WHERE seq = (SELECT MIN(seq) FROM receipts WHERE payment_id = ?)").run(a);
  const removed = await s.bank.fileDispute({ payment_id: c, text: "x" }); // c's own receipts are untouched
  assert.deepEqual([removed.outcome, /Solana seal/.test(removed.reasoning)], ["human_review", true]);

  const d = await buy(s, "failed"); // not sealed yet, so only the bank's signature can catch the edit
  s.deps.db.prepare(`UPDATE receipts SET signed = replace(signed, '"at":"2026', '"at":"2025') WHERE payment_id = ?`).run(d);
  assert.equal((await s.bank.fileDispute({ payment_id: d, text: "x" })).outcome, "human_review");
});

test("the dispute agent writes the reasoning from the bank's reads; the table keeps the outcome, and a failure keeps the table's words", async () => {
  let asked: DisputeCase | undefined;
  let read: unknown;
  // MOCK: the Claude dispute agent (#40). Real: explainDispute() in src/ai/dispute-agent.ts.
  const agent: ExplainDispute = async (c, reads) => {
    asked = c;
    read = {
      rule: (await reads.rule()).id, cart: (await reads.cart()).id,
      last_receipt: (await reads.receipts()).at(-1)?.state, deliveries: (await reads.deliveries()).map(d => d.event.kind),
      seal: (await reads.verifySeal(c.evidence.find(e => e.startsWith("rcpt_"))!)).seal,
    };
    return { reasoning: "  მაღაზიამ შეკვეთა ვერ მიიტანა.  ", by: "model" };
  };
  const s = setup({ explainDispute: agent });
  const payment_id = await buy(s, "failed");
  const d = await s.bank.fileDispute({ payment_id, text: "Never delivered" });
  assert.equal(d.outcome, "shop_refunds");
  assert.deepEqual([asked!.payment_id, asked!.complaint, asked!.outcome, asked!.evidence], [payment_id, "Never delivered", "shop_refunds", d.evidence]);
  assert.match(asked!.why, /delivery failed/);
  assert.deepEqual(read, { rule: d.evidence[0], cart: d.evidence[2], last_receipt: "held", deliveries: ["failed"], seal: "pending" });
  assert.equal(d.reasoning, "მაღაზიამ შეკვეთა ვერ მიიტანა. The receipts aren't sealed on Solana yet, so only the bank's signatures vouch for them.");
  assert.equal(s.bank.recentEvents().find(e => e.kind === "dispute.recommended")?.data?.reasoning_by, "model");

  const t = setup({ explainDispute: async () => { throw new Error("refusal"); } });
  const failed = await t.bank.fileDispute({ payment_id: await buy(t, "failed"), text: "Never delivered" });
  assert.equal(failed.outcome, "shop_refunds");
  assert.match(failed.reasoning, /^The shop reported the delivery failed, so the shop refunds\./);
  assert.equal(t.bank.recentEvents().find(e => e.kind === "dispute.recommended")?.data?.reasoning_by, "code");
});
