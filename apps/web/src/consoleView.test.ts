import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuditEvent } from "@qedi/shared";
import { addEvent, consoleStatus, eventView, flaggedShops } from "./consoleView";

const ev = (id: string, at: string, kind: AuditEvent["kind"], subject_id: string, extra: Partial<AuditEvent> = {}): AuditEvent => ({
  id, at, kind, subject_id, ...extra,
});

test('capture/cancel audit records without from/to describe the actual request, never an invented transition',()=>{
  for(const operation of ['capture','cancel']){
    const view=eventView(ev('e','t','payment.state','p',{data:{[operation]:'sending',rail:'simulator'}}));
    assert.ok(!view.title.includes('?')); assert.ok(!view.title.includes('→'));
    assert.deepEqual(view.facts,['იგზავნება']); assert.equal(view.rail,'სიმულატორი');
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

test("flagged shops come from the latest flag or unflag event per shop", () => {
  const events = [
    ev("1", "2026-12-05T10:00:01Z", "filter.flagged", "shop_c", { data: { reason: "hidden instruction" } }),
    ev("2", "2026-12-05T10:00:02Z", "filter.flagged", "shop_b"),
    ev("3", "2026-12-05T10:00:03Z", "shop.unflagged", "shop_b"),
  ];
  assert.deepEqual(flaggedShops(events), [{ shop_id: "shop_c", at: "2026-12-05T10:00:01Z", reason: "hidden instruction" }]);
  assert.deepEqual(flaggedShops([...events, ev("4", "2026-12-05T10:00:04Z", "filter.flagged", "shop_b")]).map((s) => s.shop_id), ["shop_c", "shop_b"]);
});

test("the console speaks about the customer, not to them", () => {
  const waiting = eventView(ev("e", "t", "payment.state", "pay_1", { data: { from: "new", to: "pending_approval" } }));
  assert.equal(waiting.title, "ახალი → ელის მომხმარებლის დასტურს");
  const no = consoleStatus({ state: "declined", reasons: ["CUSTOMER_DECLINED"], amount_tetri: 100 });
  assert.equal(no.label, "მომხმარებელმა უარი თქვა");
  assert.deepEqual(eventView(ev("e", "t", "payment.decided", "p", { reasons: ["SHOP_NOT_ALLOWED"], data: { state: "declined" } })).reasons, ["მაღაზია წესში არ არის"]);
});
