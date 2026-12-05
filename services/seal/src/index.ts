// Batches receipt fingerprints, seals one Merkle root per batch on Solana Devnet, and proves a receipt is in a sealed batch.
// Owner: Gari (moved from Giorgi). The bank calls add() for every signed receipt and proof() for /api/receipts/:id/verify.
import { createHash } from "node:crypto";
import { Connection } from "@solana/web3.js";
import { merkleProof, merkleRoot, verifyProof, type ProofStep } from "./merkle.js";
import { RPC, ensureFunds, explorerUrl, readSealedRoot, sealRoot, sealerKeypair } from "./solana.js";

export { merkleRoot, merkleProof, verifyProof, explorerUrl, readSealedRoot };

/** Same canonical form as packages/shared: keys sorted recursively, undefined dropped. */
function canonical(v: unknown): string {
  const sort = (x: unknown): unknown => Array.isArray(x) ? x.map(sort)
    : x && typeof x === "object" ? Object.fromEntries(Object.keys(x as object).sort().filter((k) => (x as Record<string, unknown>)[k] !== undefined).map((k) => [k, sort((x as Record<string, unknown>)[k])]))
    : x;
  return JSON.stringify(sort(v));
}
export const fingerprint = (signedReceipt: unknown) => createHash("sha256").update(canonical(signedReceipt)).digest("hex");

interface Batch { leaves: string[]; root: string; signature?: string; error?: string; at: string }
export interface SealProof { seal: "pending" | "sealed" | "failed"; leaf: string; merkle_root?: string; proof?: ProofStep[]; solana_tx?: string; explorer?: string; onchain_match?: boolean; finalized?: boolean; error?: string }

export function createSealer(opts: { intervalMs?: number; onLog?: (kind: "ok" | "error" | "check", text: string) => void } = {}) {
  const pending: string[] = [];
  const batches: Batch[] = [];
  const conn = new Connection(RPC, "confirmed");
  const log = opts.onLog ?? (() => {});
  let timer: NodeJS.Timeout | undefined;

  async function flush() {
    if (pending.length === 0) return;
    const leaves = pending.splice(0, pending.length);
    const batch: Batch = { leaves, root: merkleRoot(leaves), at: new Date().toISOString() };
    batches.push(batch);
    try {
      const kp = sealerKeypair();
      await ensureFunds(conn, kp);
      batch.signature = await sealRoot(batch.root, leaves.length, conn, kp);
      log("check", `Solana Devnet: ${leaves.length} ქვითრის ანაბეჭდი დაიბეჭდა (${batch.signature.slice(0, 10)}…)`);
    } catch (e) {
      batch.error = e instanceof Error ? e.message : String(e);
      log("error", `Solana Devnet: ბეჭდვა ვერ მოხერხდა (${batch.error.slice(0, 80)}). მისამართის შევსება: faucet.solana.com, ${sealerKeypair().publicKey.toBase58()}`);
    }
  }

  return {
    add(signedReceipt: unknown) { pending.push(fingerprint(signedReceipt)); },
    start() { timer = setInterval(() => void flush(), opts.intervalMs ?? 60_000); },
    stop() { if (timer) clearInterval(timer); },
    flush,
    async proof(signedReceipt: unknown): Promise<SealProof> {
      const leaf = fingerprint(signedReceipt);
      const b = batches.find((x) => x.leaves.includes(leaf));
      if (!b) return { seal: "pending", leaf };
      const proof = merkleProof(b.leaves, b.leaves.indexOf(leaf));
      if (!b.signature) return { seal: "failed", leaf, merkle_root: b.root, proof, error: b.error };
      const onchain = await readSealedRoot(b.signature, conn).catch(() => ({ root: undefined, finalized: false }));
      return {
        seal: "sealed", leaf, merkle_root: b.root, proof, solana_tx: b.signature, explorer: explorerUrl(b.signature),
        onchain_match: onchain.root === b.root && verifyProof(leaf, proof, b.root), finalized: onchain.finalized,
      };
    },
    address: () => sealerKeypair().publicKey.toBase58(),
  };
}
