import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "@qedi/shared/node";
import { MEMO_PATTERN, merkleRoot, sealMemo } from "./index";

const leaf = (n: number) => sha256Hex(`receipt ${n}`);

test("the root changes when any receipt changes, is removed or is reordered", () => {
  for (const size of [1, 2, 3, 5, 8]) {
    const leaves = Array.from({ length: size }, (_, i) => leaf(i));
    const root = merkleRoot(leaves);
    assert.equal(merkleRoot([...leaves]), root);
    leaves.forEach((_, i) => assert.notEqual(merkleRoot(leaves.with(i, leaf(100 + i))), root, `size ${size}, edit ${i}`));
    if (size > 1) {
      assert.notEqual(merkleRoot(leaves.slice(1)), root);
      assert.notEqual(merkleRoot([...leaves].reverse()), root);
    }
  }
  assert.throws(() => merkleRoot([]));
});

test("no other list of hashes gives the same root", () => {
  const [a, b, c, d] = [0, 1, 2, 3].map(leaf);
  const l = (h: string) => sha256Hex("qedi-leaf:" + h);
  const n = (x: string, y: string) => sha256Hex("qedi-node:" + x + y);
  assert.equal(merkleRoot([a, b, c, d]), n(n(l(a), l(b)), n(l(c), l(d))));
  assert.notEqual(merkleRoot([n(l(a), l(b)), n(l(c), l(d))]), merkleRoot([a, b, c, d])); // inner nodes passed off as receipts
  assert.notEqual(merkleRoot([a, b, c, c]), merkleRoot([a, b, c]));                      // a duplicated last receipt
});

test("the memo carries the range and the root, and nothing else", () => {
  const memo = sealMemo(1, 12, leaf(0));
  assert.equal(memo, `qedi-seal:v1:1-12:${leaf(0)}`);
  assert.equal(`Program log: Memo (len 94): "${memo}"`.match(MEMO_PATTERN)?.[0], memo);
});
