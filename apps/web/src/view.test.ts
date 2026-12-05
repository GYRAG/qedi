import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Rule } from "@qedi/shared";
import { gel } from "./format";
import { paymentStatus, ruleLines } from "./view";

test("gel formats integer tetri without floats", () => {
  assert.equal(gel(10_400), "104 ₾");
  assert.equal(gel(4_250), "42,50 ₾");
  assert.equal(gel(5), "0,05 ₾");
  assert.equal(gel(153_500), "1 535 ₾");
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
  assert.match(text, /მაღაზია A, მაღაზია B/);
  assert.match(text, /მკითხოს/);
  assert.match(text, /•••• 4417/);
});
