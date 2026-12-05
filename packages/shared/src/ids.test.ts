import assert from "node:assert/strict";
import test from "node:test";
import { newId } from "./ids";

test("newId prefixes a UUID with the requested id type", () => {
  assert.match(newId("pay"), /^pay_[0-9a-f-]{36}$/);
});
