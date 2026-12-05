import { test } from "node:test";
import assert from "node:assert/strict";
import { fingerprint, merkleProof, merkleRoot, verifyProof } from "../src/index.js";

const receipt = (n: number, item = "milk_1l") => ({ domain: "qedi/receipt/v1", payload: { id: `rcpt_${n}`, seq: n, cart_hash: item, amount_tetri: 450 }, signer: "bank", sig: `s${n}` });

test("every receipt in a batch proves against the root, for odd and even batch sizes", () => {
  for (const size of [1, 2, 3, 5, 8]) {
    const leaves = Array.from({ length: size }, (_, i) => fingerprint(receipt(i)));
    const root = merkleRoot(leaves);
    leaves.forEach((leaf, i) => assert.ok(verifyProof(leaf, merkleProof(leaves, i), root), `size ${size}, leaf ${i}`));
  }
});

test("an edited receipt (same price, different item) fails against the sealed root", () => {
  const leaves = [receipt(1), receipt(2), receipt(3)].map(fingerprint);
  const root = merkleRoot(leaves);
  const edited = fingerprint(receipt(2, "banana_1kg"));
  assert.equal(verifyProof(edited, merkleProof(leaves, 1), root), false);
});

test("fingerprint ignores key order", () => {
  assert.equal(fingerprint({ a: 1, b: { c: 2, d: 3 } }), fingerprint({ b: { d: 3, c: 2 }, a: 1 }));
});
