import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Cart, PaymentState, Rule } from "@qedi/shared";
import { gel } from "./format";
import { reasonLabel, t } from "./strings";
import { approvedByCustomer, categoryGlyph, glyphFor, paymentStatus, ruleLines, summaryParts } from "./view";

test("gel formats integer tetri without floats", () => {
  assert.equal(gel(10_400), "104 ₾");
  assert.equal(gel(4_250), "42.50 ₾");
  assert.equal(gel(5), "0.05 ₾");
  assert.equal(gel(153_500), "1535 ₾");
  assert.equal(gel(-1_200), "-12 ₾");
  assert.throws(() => gel(10.5));
});

test("customer refusal and bank refusal read differently", () => {
  const byCustomer = paymentStatus({ state: "declined", reasons: ["CUSTOMER_DECLINED"], amount_tetri: 14_000 });
  const byBank = paymentStatus({ state: "declined", reasons: ["PAYMENT_DECLINED"], amount_tetri: 3_100 });
  assert.notEqual(byCustomer.label, byBank.label);
  assert.notEqual(byCustomer.note, byBank.note);
  assert.notEqual(byCustomer.icon, byBank.icon);
  assert.equal(byBank.tone, "negative");
  assert.equal(byCustomer.tone, "neutral");
});

test("a declined payment with another reason shows that reason", () => {
  const s = paymentStatus({ state: "declined", reasons: ["KEY_REVOKED"], amount_tetri: 10_400 });
  assert.match(s.note ?? "", /გაუქმებულია/);
});

test("history keeps request, hold, done, unknown and refund apart", () => {
  const labels = (["pending_approval", "held", "captured", "unknown", "refunded"] as const).map(
    (state) => paymentStatus({ state, reasons: [], amount_tetri: 1_000, refunded_tetri: 1_000 }).label,
  );
  assert.equal(new Set(labels).size, labels.length);
});

test("a partial refund shows the refunded amount", () => {
  const s = paymentStatus({ state: "refunded", reasons: [], amount_tetri: 3_500, refunded_tetri: 1_200 });
  assert.match(s.label, /12 ₾/);
});

test("rule lines come from the structured rule the bank checks", () => {
  const rule: Rule = {
    id: "rule_1",
    customer_id: "cus_demo",
    funding: { kind: "tbc_saved_card", rec_id: "rec_••••", masked: "•••• 4417" },
    period: { kind: "month", budget_tetri: 30_000 },
    per_order_max_tetri: 10_000,
    categories: ["food", "pharmacy"],
    shops: ["shop_a", "shop_b"],
    expires_at: "2027-01-04T10:00:00.000Z",
    over_limit: "ask",
    created_at: "2026-12-05T10:00:00.000Z",
  };
  const text = ruleLines(rule)
    .map((l) => `${l.label}: ${l.value}`)
    .join("\n");
  assert.match(text, /300 ₾ თვეში/);
  assert.match(text, /100 ₾-მდე, მიწოდების ჩათვლით/);
  assert.match(text, /სურსათი, აფთიაქი/);
  assert.match(text, /სუპერმარკეტი „ბაზარი“, მარკეტი „ფოთოლი“/);
  assert.match(text, /თუ შეკვეთა წესს სცდება: ბანკი ჯერ შენ გკითხავს/);
  // The over-limit answer follows the two limits it governs.
  assert.ok(text.indexOf("ბანკი ჯერ შენ გკითხავს") < text.indexOf("სურსათი, აფთიაქი"));
  assert.match(text, /•••• 4417/);
});

const cartWith = (...categories: string[]): Cart =>
  ({
    id: "cart_t",
    shop_id: "shop_a",
    items: categories.map((category, i) => ({ product_id: `p${i}`, name: "x", category, qty: 1, unit_price_tetri: 100 })),
    fees_tetri: 0,
    total_tetri: categories.length * 100,
    currency: "GEL",
    delivery_ref: "addr_demo_home",
    expires_at: "2026-12-05T12:00:00Z",
  }) as Cart;

test("a cart with an unknown category gets the 'other' icon, never a crash", () => {
  assert.equal(glyphFor(cartWith("weapons")), categoryGlyph.other);
  assert.equal(glyphFor(cartWith("constructor", "toString")), categoryGlyph.other);
  assert.equal(glyphFor(cartWith("weapons", "pharmacy")), categoryGlyph.pharmacy);
  assert.equal(glyphFor(null), categoryGlyph.other);
});

test("the one-time approval badge shows only after the customer said yes", () => {
  const states = (...list: PaymentState[]) => list.map((state) => ({ payload: { state } }));
  // Waiting for an answer, refused, or the cart expired: no "reserved" receipt.
  assert.equal(approvedByCustomer({ approval_id: "appr_1", receipts: states("pending_approval") }), false);
  assert.equal(approvedByCustomer({ approval_id: "appr_1", receipts: states("pending_approval", "declined") }), false);
  // Said yes: pending_approval → reserved, even when TBC declines it afterwards.
  assert.equal(approvedByCustomer({ approval_id: "appr_1", receipts: states("pending_approval", "reserved", "submitting", "held") }), true);
  assert.equal(approvedByCustomer({ approval_id: "appr_1", receipts: states("pending_approval", "reserved", "submitting", "declined") }), true);
  // Within the rule, no approval at all.
  assert.equal(approvedByCustomer({ receipts: states("reserved", "submitting", "held") }), false);
});

test("the rule confirmation shows the bank's summary word for word, one term per line", () => {
  const summary = "თვეში 300.00₾ · შეკვეთაზე მაქსიმუმ 100.00₾ · მაღაზიები: shop_a, shop_b";
  assert.deepEqual(summaryParts(summary), ["თვეში 300.00₾", "შეკვეთაზე მაქსიმუმ 100.00₾", "მაღაზიები: shop_a, shop_b"]);
  assert.equal(summaryParts(summary).join(" · "), summary);
  assert.deepEqual(summaryParts(""), []);
});

test("a reason code this app doesn't know yet shows as itself", () => {
  assert.equal(reasonLabel("KEY_EXISTS"), "KEY_EXISTS");
  assert.notEqual(reasonLabel("PAYMENT_DECLINED"), "PAYMENT_DECLINED");
});


test("rule issuance names only the confirmation recorded for that grant", () => {
  assert.match(t.key.issued("today", "button"), /დადასტურდა ღილაკით/);
  assert.doesNotMatch(t.key.issued("today", "button"), /წვდომის გასაღებით/);
  assert.match(t.key.issued("today", "passkey"), /დადასტურდა წვდომის გასაღებით/);
  assert.doesNotMatch(t.key.issued("today"), /დადასტურდა წვდომის გასაღებით/);
  assert.equal(t.key.issued("today"), "გაიცა today");
});
