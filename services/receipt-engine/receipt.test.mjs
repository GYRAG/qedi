import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import test from 'node:test';
import { inspectReceipt, proveReceipt, signReceipt, verifyInclusion } from './receipt.mjs';

const bank = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const payload = {
  seq: 1, payment_id: 'pay_demo', id: 'rcpt_demo1', amount_tetri: 9600,
  state: 'captured', rule_hash: 'ab'.repeat(32), cart_hash: 'cd'.repeat(32),
  at: '2026-12-05T12:00:00Z', tbc_pay_id: 'ტესტი 😀\n"1"',
};
const reference = value => JSON.stringify(value, [...new Set([
  'domain','payload','sig','signer',...Object.keys(payload),'approval_id','refunded_tetri',
])].sort());
const sha = bytes => createHash('sha256').update(bytes).digest();
const signed = signReceipt(payload, bank.privateKey);

test('Rust and independent Node canonical bytes, Ed25519 and whole-envelope SHA-256 agree', () => {
  const text = reference({ domain:'qedi/receipt/v1', payload });
  assert.ok(verify(null, Buffer.from(text), bank.publicKey, Buffer.from(signed.sig, 'base64url')));
  const fromBank = { signer:'bank', sig:sign(null, Buffer.from(text), bank.privateKey).toString('base64url'),
    payload:Object.fromEntries(Object.entries(payload).reverse()), domain:'qedi/receipt/v1' };
  assert.equal(inspectReceipt(fromBank, bank.publicKey).fingerprint, sha(reference(fromBank)).toString('hex'));
});

test('changed amount, cart, state, signer, domain, signature or bank key fails verification', () => {
  for (const change of [{ amount_tetri:10400 }, { cart_hash:'aa'.repeat(32) }, { state:'unknown' }]) {
    assert.throws(() => inspectReceipt({ ...signed, payload:{ ...payload, ...change } }, bank.publicKey));
  }
  for (const change of [{ signer:'shop_a' }, { domain:'qedi/cart/v1' }, { sig:Buffer.alloc(64).toString('base64url') }]) {
    assert.throws(() => inspectReceipt({ ...signed, ...change }, bank.publicKey));
  }
  assert.throws(() => inspectReceipt(signed, other.publicKey));
});

test('receipt schema rejects malformed values and preserves optional refund evidence', () => {
  for (const change of [{ seq:0 }, { amount_tetri:1.5 }, { amount_tetri:-1 }, { amount_tetri:2**53 },
    { rule_hash:'x' }, { approval_id:null }, { at:'yesterday' }, { state:'paid' }, { unexpected:true }]) {
    assert.throws(() => signReceipt({ ...payload, ...change }, bank.privateKey));
  }
  const refund = signReceipt({ ...payload, state:'refunded', approval_id:'appr_demo', refunded_tetri:400 }, bank.privateKey);
  assert.ok(inspectReceipt(refund, bank.publicKey).fingerprint);
});

const batch = ['held','captured','refunded'].map((state, i) => signReceipt({
  ...payload, id:'rcpt_demo'+(i+1), seq:i+1, state,
  ...(state === 'refunded' ? { refunded_tetri:400 } : {}),
}, bank.privateKey));

test('all three positions in an odd batch match an independently computed root', () => {
  const leaves = batch.map(r => sha(reference(r)));
  const parent = (a,b) => sha(Buffer.concat([Buffer.from([1]),a,b]));
  const root = parent(parent(leaves[0],leaves[1]),leaves[2]).toString('hex');
  for (let i=0; i<batch.length; i++) {
    const proof = proveReceipt(batch,i,bank.publicKey);
    assert.equal(proof.root,root);
    assert.ok(verifyInclusion(batch[i],proof.steps,root,bank.publicKey));
    assert.equal(verifyInclusion(batch[(i+1)%3],proof.steps,root,bank.publicKey),false);
    assert.equal(verifyInclusion(batch[i],proof.steps,'00'.repeat(32),bank.publicKey),false);
    const flipped = proof.steps.map(s => ({ ...s, side:s.side === 'right' ? 'left' : 'right' }));
    assert.equal(verifyInclusion(batch[i],flipped,root,bank.publicKey),false);
  }
});

test('one receipt can be sealed and malformed batches fail before returning a proof', () => {
  const one = proveReceipt([signed],0,bank.publicKey);
  assert.deepEqual(one.steps,[]);
  assert.ok(verifyInclusion(signed,[],one.root,bank.publicKey));
  for (const invalid of [[],[batch[0],batch[2]], [batch[1],batch[0]], [batch[0],batch[0]],
    [batch[0],signReceipt({ ...payload,seq:2,id:batch[0].payload.id },bank.privateKey)],
    [batch[0],{ ...batch[1], sig:batch[0].sig }]]) {
    assert.throws(() => proveReceipt(invalid,0,bank.publicKey));
  }
  assert.throws(() => proveReceipt(batch,3,bank.publicKey));
});
