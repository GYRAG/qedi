// Receipt seals: one Merkle root per batch of receipt hashes, written to Solana devnet as a memo.
// Only the seq range and the root go on chain: no customer data. The devnet writer is in ./devnet.
import { sha256Hex } from "@qedi/shared/node";

// As in RFC 6962: leaves and inner nodes are hashed with different prefixes, and an odd node moves up as it is,
// so no other list of hashes gives the same root.
const leaf = (hash: string) => sha256Hex("qedi-leaf:" + hash);
const node = (left: string, right: string) => sha256Hex("qedi-node:" + left + right);

export function merkleRoot(receiptHashes: string[]): string {
  if (!receiptHashes.length) throw new Error("A seal needs at least one receipt");
  let level = receiptHashes.map(leaf);
  while (level.length > 1) level = level.flatMap((h, i) => i % 2 ? [] : [i + 1 < level.length ? node(h, level[i + 1]) : h]);
  return level[0];
}

export const sealMemo = (from_seq: number, to_seq: number, root: string) => `qedi-seal:v1:${from_seq}-${to_seq}:${root}`;
export const MEMO_PATTERN = /qedi-seal:v1:\d+-\d+:[0-9a-f]{64}/;

export const explorerUrl = (tx: string) => `https://explorer.solana.com/tx/${tx}?cluster=devnet`;

/** Where seals are written. The bank's tests use a fake; ./devnet is the real one. */
export interface SealChain {
  /** Writes the memo and returns the transaction signature once it's confirmed. */
  write(memo: string): Promise<string>;
  /** The seal memo in that transaction, and whether the transaction is finalized. undefined: not found. */
  read(tx: string): Promise<{ memo?: string; finalized: boolean } | undefined>;
}
