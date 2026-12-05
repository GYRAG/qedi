import assert from "node:assert/strict";
import test from "node:test";
import { canonical } from "./canonical";

test("canonical sorts nested keys and omits undefined object fields", () => {
  const value = { b: 1, a: { d: [1, { f: true, e: null }], c: "x" }, u: undefined };
  assert.equal(canonical(value), '{"a":{"c":"x","d":[1,{"e":null,"f":true}]},"b":1}');
  assert.equal(canonical({ "10": 1, "2": 2, a: 3 }), '{"10":1,"2":2,"a":3}');
  assert.equal(canonical("გამარჯობა"), '"გამარჯობა"');
});

test("canonical rejects unsupported values", () => {
  for (const value of [NaN, Infinity, new Date(), undefined, [undefined], 1n, new Map(), Symbol(), () => 0]) {
    assert.throws(() => canonical(value));
  }
});
