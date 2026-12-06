import assert from "node:assert/strict";
import { test } from "node:test";
import { takeEvents } from "./api/sse";
import { applyEvent, decisionOf, endTurn, movedOn, openDecisions, type ChatTurn } from "./chat";
import { reasonLabel } from "./strings";
import { decisionView } from "./view";

const turn = (): ChatTurn => ({ id: 1, message: "იყიდე კვირის საყიდლები, 60 ლარამდე", items: [], state: "running" });

test("server-sent events split across chunks come out whole", () => {
  const first = takeEvents('data: {"type":"step","text":"ვეძებ"}\n\ndata: {"type":"st');
  assert.deepEqual(first.events, [{ type: "step", text: "ვეძებ" }]);
  const second = takeEvents(first.rest + 'ep","text":"კალათა"}\n\n');
  assert.deepEqual(second.events, [{ type: "step", text: "კალათა" }]);
  assert.equal(second.rest, "");
});

test("an event that isn't JSON is skipped, not fatal", () => {
  const { events } = takeEvents('data: oops\n\ndata: {"type":"done","text":""}\r\n\r\n');
  assert.deepEqual(events, [{ type: "done", text: "" }]);
});

test("a turn collects steps, the bank's Decision and the agent's answer", () => {
  let t = turn();
  t = applyEvent(t, { type: "step", text: "ვამოწმებ ჩემს ლიმიტებს" });
  t = applyEvent(t, {
    type: "decision",
    text: "ბანკმა გადახდა უარყო (OVER_PER_ORDER)",
    data: { payment_id: "pay_1", status: "declined", reasons: ["OVER_PER_ORDER"] },
  });
  t = applyEvent(t, { type: "done", text: "ვერ ვიყიდე." });
  assert.equal(t.state, "done");
  assert.deepEqual(t.items, [
    { kind: "step", text: "ვამოწმებ ჩემს ლიმიტებს" },
    { kind: "decision", decision: { payment_id: "pay_1", status: "declined", reasons: ["OVER_PER_ORDER"] } },
    { kind: "answer", text: "ვერ ვიყიდე." },
  ]);
  // Nothing counts after the turn ended.
  assert.equal(applyEvent(t, { type: "step", text: "late" }), t);
});

test("a decision event without a real Decision stays a plain step", () => {
  const t = applyEvent(turn(), { type: "decision", text: "ბანკის პასუხი", data: { status: "approved" } });
  assert.deepEqual(t.items, [{ kind: "step", text: "ბანკის პასუხი" }]);
  assert.equal(decisionOf({ payment_id: "pay_1", status: "maybe", reasons: [] }), undefined);
});

test("a stream that ends without done or error is cut, and an error ends the turn", () => {
  assert.equal(endTurn(turn()).state, "cut");
  const failed = applyEvent(turn(), { type: "error", text: "აგენტს შეცდომა მოუვიდა." });
  assert.equal(failed.state, "failed");
  assert.equal(endTurn(failed).state, "failed");
});

test("unknown is its own state, not a decline", () => {
  const unknown = decisionView({ payment_id: "pay_1", status: "unknown", reasons: [] });
  assert.equal(unknown.tone, "review");
  assert.notEqual(unknown.label, decisionView({ payment_id: "pay_2", status: "declined", reasons: [] }).label);
  const t = applyEvent(turn(), { type: "decision", text: "", data: { payment_id: "pay_1", status: "unknown", reasons: [] } });
  assert.deepEqual(openDecisions([t]).map((d) => d.payment_id), ["pay_1"]);
});

test("the customer's no and the bank's no read differently; reasons are Georgian", () => {
  const you = decisionView({ payment_id: "p", status: "declined", reasons: ["CUSTOMER_DECLINED"] });
  const bank = decisionView({ payment_id: "p", status: "declined", reasons: ["PAYMENT_DECLINED"] });
  assert.notEqual(you.label, bank.label);
  assert.equal(you.tone, "neutral");
  assert.equal(bank.tone, "negative");
  assert.equal(reasonLabel("OVER_PER_ORDER"), "აჭარბებს ერთი შეკვეთის ლიმიტს");
});

test("a decline stays a decline when the payment was released, not moved on", () => {
  // The key was revoked between the reservation and sending: the bank declines and the payment is released.
  assert.equal(movedOn("declined", "released"), false);
  assert.equal(movedOn("declined", "declined"), false);
  assert.equal(movedOn("approved", "held"), false);
  assert.equal(movedOn("approved", "captured"), true);
  assert.equal(movedOn("unknown", "unknown"), false);
  assert.equal(movedOn("unknown", "held"), true);
  assert.equal(movedOn("pending_approval", "held"), true);
});
