# Qedi receipt engine

Local offline prototype for the bank's Signed<Receipt> contract in AGENTS.md.
Work on this module in the separate codex/receipt-engine checkout. All feature
files are under services/receipt-engine. The bank and rails can develop independently.

## Run from this directory

Requires stable Rust and Node.js 22+. The adapter runs the local debug binary.

```powershell
cargo build --locked
node --test receipt.test.mjs
```

For a machine with the locked crates already cached, add `--offline` to the build.
The tests use ephemeral Ed25519 keys and in-memory examples. No credentials are needed.

## Call from Node

```js
import { signReceipt, inspectReceipt, proveReceipt, verifyInclusion } from './receipt.mjs';

const signed = signReceipt(payload, bankPrivateKey);
const { fingerprint } = inspectReceipt(signed, bankPublicKey);
const { root, steps } = proveReceipt([signed], 0, bankPublicKey);
const included = verifyInclusion(signed, steps, root, bankPublicKey);
```

The trusted bank supplies the existing Receipt payload, with its committed sequence,
payment state, amount in tetri, rule and cart hashes, optional approval and provider
references, and UTC timestamp. The bank owns durable storage, retry handling,
and sequence allocation. Keep money decisions in the payment engine. A retry of a
stored event should return the stored signed receipt. A new committed state change
gets a new sequence and receipt id.

The Rust CLI reads one JSON value on stdin. It validates the closed receipt schema,
produces canonical signing bytes, fingerprints the entire signed envelope, and
constructs or checks Merkle paths. The Node adapter performs Ed25519 operations using
the caller's KeyObjects. Private keys stay in the bank process. Supply the bank public
key from trusted configuration. Malformed input and invalid signatures raise errors.
A well-formed proof that fails to match the supplied root returns false.

Batch entries must have distinct ids and consecutive increasing sequence numbers.
A leaf is SHA-256 of the canonical signed envelope. Each internal node is
SHA-256(0x01 || left || right) over raw digest bytes. An unpaired node advances
unchanged. Paths run from leaf to root. The sealer and verifier must use this same
tree convention. The lower-level Rust commands inspect, prove and check-proof
perform structural and digest checks only. Use the Node entry points when authenticity
is required.

The example above checks a local root. For independent verification, the Solana
integration must separately obtain a trusted root from the intended finalized memo,
then pass that root to verifyInclusion. This module has no network, database,
HTTP endpoint, background service or dependency on the running payment engine.

## Integration handoff

The five tests cover cross-language signing bytes and digest, tampering and untrusted
keys, receipt field validation, odd and single-leaf batches, and invalid sequence
order. When the shared bank package lands, run these examples against its actual
sign and verify helpers before enabling the adapter. Use its signing path if the bank
already issues the envelope.
