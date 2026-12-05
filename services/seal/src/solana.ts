// Writes a Merkle root of receipt fingerprints to Solana Devnet in a Memo transaction, and reads it back.
// Only the root goes on-chain: no customer data, no basket. Devnet only (hackathon rule).
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL, clusterApiUrl } from "@solana/web3.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const RPC = process.env.SOLANA_RPC ?? clusterApiUrl("devnet");
const KEY_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".keys", "solana-sealer.json");

/** The sealer's devnet keypair in .keys/solana-sealer.json (created on first use; never commit it). */
export function sealerKeypair(): Keypair {
  if (existsSync(KEY_FILE)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEY_FILE, "utf8"))));
  const kp = Keypair.generate();
  mkdirSync(dirname(KEY_FILE), { recursive: true });
  writeFileSync(KEY_FILE, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}

export const memoText = (root: string, count: number) => `qedi-seal:v1:${root}:${count}`;

export async function ensureFunds(conn: Connection, kp: Keypair): Promise<number> {
  const bal = await conn.getBalance(kp.publicKey);
  if (bal >= 0.01 * LAMPORTS_PER_SOL) return bal;
  try {
    const sig = await conn.requestAirdrop(kp.publicKey, 0.5 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
  } catch { /* the public faucet is rate-limited; fund by hand at faucet.solana.com */ }
  return conn.getBalance(kp.publicKey);
}

export async function sealRoot(root: string, count: number, conn = new Connection(RPC, "confirmed"), kp = sealerKeypair()): Promise<string> {
  const ix = new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data: Buffer.from(memoText(root, count), "utf8") });
  return sendAndConfirmTransaction(conn, new Transaction().add(ix), [kp], { commitment: "confirmed" });
}

/** Reads the memo of a confirmed transaction and returns the root in it, if any. */
export async function readSealedRoot(signature: string, conn = new Connection(RPC, "confirmed")): Promise<{ root?: string; finalized: boolean }> {
  const tx = await conn.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  if (!tx) return { finalized: false };
  const logs = tx.meta?.logMessages ?? [];
  const line = logs.find((l) => l.includes("qedi-seal:v1:"));
  const m = line?.match(/qedi-seal:v1:([0-9a-f]{64})/);
  const status = await conn.getSignatureStatus(signature, { searchTransactionHistory: true });
  return { root: m?.[1], finalized: status.value?.confirmationStatus === "finalized" };
}

export const explorerUrl = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
