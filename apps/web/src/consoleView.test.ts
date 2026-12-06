import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuditEvent } from "@qedi/shared";
import { withDisputes, type DisputeView, type PaymentView } from "./api/types";
import { addEvent, consoleStatus, eventView, flagReasonText, refundsOnConfirm, splitDisputes } from "./consoleView";

const ev = (id: string, at: string, kind: AuditEvent["kind"], subject_id: string, extra: Partial<AuditEvent> = {}): AuditEvent => ({
  id, at, kind, subject_id, ...extra,
});

test('capture/cancel audit records without from/to describe the actual request, never an invented transition',()=>{
  for(const operation of ['capture','cancel']){
    const view=eventView(ev('e','t','payment.state','p',{data:{[operation]:'sending',rail:'simulator'}}));
    assert.ok(!view.title.includes('?')); assert.ok(!view.title.includes('→'));
    assert.match(view.title,/მოთხოვნა გაიგზავნა/); assert.equal(view.rail,'სიმულატორი');
  }
});

test("events replayed on reconnect show once, in time order", () => {
  let list: AuditEvent[] = [];
  list = addEvent(list, ev("evt_2", "2026-12-05T10:00:02Z", "rule.created", "rule_1"));
  list = addEvent(list, ev("evt_1", "2026-12-05T10:00:01Z", "key.issued", "key_1"));
  list = addEvent(list, ev("evt_2", "2026-12-05T10:00:02Z", "rule.created", "rule_1"));
  assert.deepEqual(list.map((e) => e.id), ["evt_1", "evt_2"]);
  assert.equal(addEvent(list, ev("evt_3", "2026-12-05T10:00:03Z", "key.revoked", "key_1"), 2).length, 2);
});

test("a lost TBC response reads submitting → unknown, labelled with its rail", () => {
  const view = eventView(ev("e", "t", "payment.state", "pay_1", { data: { from: "submitting", to: "unknown", rail: "simulator" } }));
  assert.equal(view.title, "იგზავნება → დასაზუსტებელია");
  assert.equal(view.tone, "review");
  assert.equal(view.rail, "სიმულატორი");
  assert.equal(eventView(ev("e", "t", "payment.state", "pay_1", { data: { from: "unknown", to: "held", rail: "TBC" } })).rail, "TBC");
});

test("a decision shows its reasons in Georgian, amount and shop", () => {
  const view = eventView(ev("e", "t", "payment.decided", "pay_1", {
    reasons: ["OVER_PER_ORDER"], data: { state: "declined", amount_tetri: 10_400, shop_id: "shop_a" },
  }));
  assert.equal(view.tone, "negative");
  assert.deepEqual(view.reasons, ["აჭარბებს ერთი შეკვეთის ლიმიტს"]);
  assert.ok(view.facts.some((f) => f.includes("104")));
});

test("an illegal transition the bank refused is shown as refused", () => {
  const view = eventView(ev("e", "t", "payment.state", "pay_1", { data: { from: "released", to: "captured", error: "ILLEGAL_TRANSITION" } }));
  assert.equal(view.tone, "negative");
  assert.match(view.title, /დაუშვებელი/);
});

test("capture, cancel and refund calls get their own titles, not ? → ?", () => {
  const sent = eventView(ev("e", "t", "payment.state", "pay_1", { data: { capture: "sending", rail: "simulator" } }));
  assert.equal(sent.title, "ჩამოჭრის მოთხოვნა გაიგზავნა");
  assert.equal(sent.rail, "სიმულატორი");
  const refused = eventView(ev("e", "t", "payment.state", "pay_1", { data: { cancel: "declined", reason: "REFUSED", rail: "TBC" } }));
  assert.equal(refused.title, "ბლოკირების მოხსნაზე უარი მივიღეთ");
  assert.equal(refused.tone, "negative");
  assert.ok(refused.facts.includes("REFUSED"));
  const lost = eventView(ev("e", "t", "payment.state", "pay_1", { data: { refund: "unknown", rail: "TBC" } }));
  assert.equal(lost.title, "თანხის დაბრუნება დაუდასტურებელია");
  assert.equal(lost.tone, "review");
  for (const view of [sent, refused, lost]) assert.doesNotMatch(view.title, /\?/);
});

test("dispute events name the outcome and whether the analyst confirmed or rejected it", () => {
  const rec = eventView(ev("e", "t", "dispute.recommended", "disp_1", { data: { payment_id: "pay_1", outcome: "shop_refunds" } }));
  assert.equal(rec.title, "დავა · რეკომენდაცია: მაღაზია აბრუნებს თანხას");
  assert.ok(rec.facts.includes("pay_1"));
  const yes = eventView(ev("e", "t", "dispute.confirmed", "disp_1", { data: { payment_id: "pay_1", outcome: "operator_error", status: "confirmed" } }));
  assert.equal(yes.title, "ანალიტიკოსმა დაადასტურა: Qedi აბრუნებს თანხას");
  const no = eventView(ev("e", "t", "dispute.confirmed", "disp_1", { data: { payment_id: "pay_1", outcome: "shop_refunds", status: "rejected" } }));
  assert.equal(no.title, "ანალიტიკოსმა რეკომენდაცია უარყო");
});

test("open disputes wait for the analyst; only refund outcomes move money", () => {
  const d = (id: string, status: DisputeView["status"]) => ({ id, status });
  const { open, closed } = splitDisputes([d("a", "recommended"), d("b", "confirmed"), d("c", "rejected"), d("e", "recommended")]);
  assert.deepEqual(open.map((x) => x.id), ["a", "e"]);
  assert.deepEqual(closed.map((x) => x.id), ["b", "c"]);
  assert.equal(refundsOnConfirm("shop_refunds"), true);
  assert.equal(refundsOnConfirm("operator_error"), true);
  assert.equal(refundsOnConfirm("customer_purchase"), false);
  assert.equal(refundsOnConfirm("human_review"), false);
});

test("each payment gets its own dispute, without the customer's text", () => {
  const pay = (id: string) => ({ id }) as PaymentView;
  const dispute: DisputeView = {
    id: "disp_1", payment_id: "pay_2", outcome: "human_review", status: "recommended", reasoning: "r", evidence: [],
    text: "<b>not delivered</b>", created_at: "2026-12-05T10:00:00Z",
  };
  const [a, b] = withDisputes([pay("pay_1"), pay("pay_2")], [dispute]);
  assert.equal(a!.dispute, undefined);
  assert.equal(b!.dispute?.id, "disp_1");
  assert.equal("text" in b!.dispute!, false);
});

test("the console speaks about the customer, not to them", () => {
  const waiting = eventView(ev("e", "t", "payment.state", "pay_1", { data: { from: "new", to: "pending_approval" } }));
  assert.equal(waiting.title, "ახალი → ელის მომხმარებლის დასტურს");
  const no = consoleStatus({ state: "declined", reasons: ["CUSTOMER_DECLINED"], amount_tetri: 100 });
  assert.equal(no.label, "მომხმარებელმა უარი თქვა");
  assert.deepEqual(eventView(ev("e", "t", "payment.decided", "p", { reasons: ["SHOP_NOT_ALLOWED"], data: { state: "declined" } })).reasons, ["მაღაზია წესში არ არის"]);
});

test("the shop-data filter's reason reads in Georgian, and anything unexpected shows as the bank wrote it", () => {
  assert.equal(
    flagReasonText("rules: instruction_to_agent in shop_c (cheese_imeruli_1kg, coffee_250g)"),
    "აგენტისთვის მიცემული ინსტრუქცია · cheese_imeruli_1kg, coffee_250g · კოდის წესები",
  );
  assert.equal(flagReasonText("model: fake_authorization in shop_b (milk)"), "ყალბი ნებართვა · milk · Claude");
  assert.equal(flagReasonText("an analyst's note"), "an analyst's note");
});
