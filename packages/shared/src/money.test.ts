import assert from "node:assert/strict";
import test from "node:test";
import { formatGel, isTetri } from "./money";

test("formatGel renders signed safe integers in lari", () => {
  assert.equal(formatGel(5800), "58.00₾");
  assert.equal(formatGel(5), "0.05₾");
  assert.equal(formatGel(-150), "-1.50₾");
  assert.equal(formatGel(Number.MAX_SAFE_INTEGER), "90071992547409.91₾");
  assert.throws(() => formatGel(1.5));
  assert.throws(() => formatGel(Number.MAX_SAFE_INTEGER + 1));
});

test("isTetri accepts nonnegative safe integers", () => {
  assert.equal(isTetri(0), true);
  for (const value of [1.5, -1, "5", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(isTetri(value), false);
  }
});
