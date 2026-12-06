import assert from "node:assert/strict";
import { test } from "node:test";
import { currentTask, parseGel, taskInput } from "./task";

test("the cap's amount reads as whole tetri, and anything else is refused", () => {
  assert.equal(parseGel("60"), 6_000);
  assert.equal(parseGel(" 42.50 "), 4_250);
  assert.equal(parseGel("42,5"), 4_250);
  assert.equal(parseGel("60 ₾"), 6_000);
  assert.equal(parseGel("60 ლარი"), 6_000);
  assert.equal(parseGel("0.05"), 5);
  for (const bad of ["", "0", "0.00", "-5", "4.255", "1e3", "ორმოცი", "60₾ 50", "12345678"]) assert.equal(parseGel(bad), null, bad);
});

test("the task names categories only when it narrows the rule's, and ends after the chosen hours", () => {
  const now = Date.parse("2026-12-06T10:00:00.000Z");
  const allowed = ["food", "pharmacy"] as const;
  assert.deepEqual(taskInput(6_000, 3, [], [...allowed], now), { max_tetri: 6_000, expires_at: "2026-12-06T13:00:00.000Z" });
  assert.deepEqual(taskInput(6_000, 1, ["food", "pharmacy"], [...allowed], now), { max_tetri: 6_000, expires_at: "2026-12-06T11:00:00.000Z" });
  assert.deepEqual(taskInput(6_000, 24, ["pharmacy"], [...allowed], now), {
    max_tetri: 6_000, categories: ["pharmacy"], expires_at: "2026-12-07T10:00:00.000Z",
  });
  // A category the rule doesn't allow can't widen it: it's left out.
  assert.deepEqual(taskInput(6_000, 3, ["electronics"], [...allowed], now), { max_tetri: 6_000, expires_at: "2026-12-06T13:00:00.000Z" });
});

test("an ended task no longer shows", () => {
  const task = { max_tetri: 6_000, remaining_tetri: 1_000, expires_at: "2026-12-06T13:00:00.000Z" };
  assert.equal(currentTask(task, Date.parse("2026-12-06T12:59:59Z")), task);
  assert.equal(currentTask(task, Date.parse("2026-12-06T13:00:00Z")), undefined);
  assert.equal(currentTask(undefined, 0), undefined);
});
