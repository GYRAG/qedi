import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PaymentView, SealCheck, RuleView } from "./api/types";
import type { Rule } from "@qedi/shared";
import { PaymentBanner, CartBreakdown, RuleLimits } from "./components/PaymentSummary";
import { RepeatOutcome, AnswerText } from "./components/ChatOutcome";
import type { ChatTurn } from "./chat";
import { Button } from "./components/ui";
import { receiptCheckFor } from "./payment-presentation";

const p: PaymentView = {
  id: "pay_test", state: "held", reasons: [], amount_tetri: 4900, shop_id: "shop_a", rail: "simulator",
  created_at: "2026-12-06T08:00:00Z", updated_at: "2026-12-06T08:00:00Z", receipts: [],
  cart: { id: "cart_test", shop_id: "shop_a", items: [{ product_id: "earphones", name: "Xiaomi Type-C Earphones White", category: "electronics", qty: 1, unit_price_tetri: 3900 }], fees_tetri: 1000, total_tetri: 4900, currency: "GEL", delivery_ref: "addr_demo_home", expires_at: "2026-12-06T08:10:00Z" },
};

test("the payment banner changes the actual state but preserves order identity and amount markup", () => {
  const held = renderToStaticMarkup(createElement(PaymentBanner, { payment: p }));
  const paid = renderToStaticMarkup(createElement(PaymentBanner, { payment: { ...p, state: "captured" } }));
  assert.match(held, /თანხა დაბლოკილია/);
  assert.doesNotMatch(held, /გადახდილია/);
  assert.match(paid, /გადახდილია/);
  assert.equal(held.match(/<div class="payment-identity">[\s\S]*$/)?.[0], paid.match(/<div class="payment-identity">[\s\S]*$/)?.[0]);
  assert.match(paid, /49<small>₾<\/small>/);
  assert.match(paid, /TBC სიმულატორი/);
  const unknown = renderToStaticMarkup(createElement(PaymentBanner, { payment: { ...p, state: "unknown" } }));
  assert.doesNotMatch(unknown, /გადახდილია/);
});

test("the visible basket displays signed item quantity, delivery and total without a disclosure", () => {
  const html = renderToStaticMarkup(createElement(CartBreakdown, { cart: p.cart! }));
  // Exact amounts, so the column reads alike: 39.00 beside 10.00, never 39 beside 6.50.
  for (const text of ["Xiaomi Type-C Earphones White", "× 1", "39.00 ₾", "მიწოდება", "10.00 ₾", "ჯამი", "49.00 ₾"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<details/);
  const free = renderToStaticMarkup(createElement(CartBreakdown, { cart: { ...p.cart!, fees_tetri: 0, total_tetri: 3900 } }));
  assert.match(free, /უფასო/);
  assert.doesNotMatch(free, /49\.00 ₾/);
});

test("a late held-receipt check cannot certify a new capture receipt", () => {
  const result: SealCheck = { ok: false, seal: "pending", merkle_root: null, solana_tx: null, signature_valid: true, binding_valid: true, browser_valid: true };
  const heldCheck = { receiptId: "rcpt_held", result };
  assert.equal(receiptCheckFor("rcpt_held", heldCheck), result);
  assert.equal(receiptCheckFor("rcpt_captured", heldCheck), undefined);
  assert.equal(receiptCheckFor(undefined, heldCheck), undefined);
  assert.equal(receiptCheckFor("rcpt_captured", { receiptId: "rcpt_captured", result }), result);
});

test("rule review distinguishes total allowance from the per-order cap, says what happens past them, and keeps absent caps absent", () => {
  const rule = { total_budget_tetri: 50000, per_order_max_tetri: 10000, categories: ["electronics"], over_limit: "decline" } as Rule;
  const html = renderToStaticMarkup(createElement(RuleLimits, { rule }));
  assert.match(html, /500 ₾/); assert.match(html, /100 ₾/);
  assert.equal((html.match(/<dt>/g) ?? []).length, 3);
  assert.match(html, /ბანკი უარს ეტყვის/);
  assert.match(renderToStaticMarkup(createElement(RuleLimits, { rule: { ...rule, over_limit: "ask" } })), /ბანკი ჯერ შენ გკითხავს/);
  const single = renderToStaticMarkup(createElement(RuleLimits, { rule: { ...rule, per_order_max_tetri: undefined } }));
  assert.doesNotMatch(single, /100 ₾/);
});

test("a loading action stays disabled even when its normal validation says enabled", () => {
  const html = renderToStaticMarkup(createElement(Button, { busy: true, disabled: false }, "Confirm"));
  assert.match(html, /disabled=""/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /მუშავდება/);
});

test("safe repeat identifies the existing captured payment, its receipt and the matching rule's remaining allowance", () => {
  const payment: PaymentView = { ...p, rule_id: "rule_match", state: "captured", receipts: [{ domain: "qedi/receipt/v1", signer: "bank", sig: "fixture", payload: { id: "rcpt_capture", payment_id: p.id, seq: 4, amount_tetri: 4900, state: "captured", at: p.updated_at, cart_hash: "fixture", rule_hash: "fixture" } }] };
  const turn: ChatTurn = { id: 2, message: "buy", state: "done", requestId: "same", items: [{ kind: "decision", decision: { status: "approved", payment_id: p.id, reasons: [] } }] };
  const rule = { rule: { id: "rule_match", total_budget_tetri: 50000 }, remaining: { total_tetri: 45100 } } as RuleView;
  const html = renderToStaticMarkup(createElement(RepeatOutcome, { turn, payments: [payment], rules: [rule] }));
  assert.match(html, /451 ₾/); assert.match(html, /ქვითარი №4/); assert.match(html, /გადახდილია/);
  assert.match(html, /#history\/pay_test/); assert.doesNotMatch(html, /თანხა დაბლოკილია/);
  const missing = renderToStaticMarkup(createElement(RepeatOutcome, { turn, payments: [payment], rules: [{ ...rule, rule: { ...rule.rule, id: "unrelated" } }] }));
  assert.doesNotMatch(missing, /451/);
  assert.equal(renderToStaticMarkup(createElement(RepeatOutcome, { turn, payments: [], rules: [rule] })), "");
});

test("model emphasis renders readably without turning untrusted text into HTML", () => {
  const html = renderToStaticMarkup(createElement(AnswerText, { text: "**ჯამი:** 49 ₾ <img src=x onerror=alert(1)>" }));
  assert.match(html, /<strong>ჯამი:<\/strong>/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});
