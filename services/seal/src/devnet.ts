// The real SealChain: a memo transaction on Solana devnet, paid by the sealer key from `npm run keys`.
// Devnet only (hackathon rule): it refuses to write to any cluster whose genesis hash isn't devnet's.
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { loadSolanaSecretKey } from "@qedi/shared/node";
import { MEMO_PATTERN, type SealChain } from "./index";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export function devnetChain(rpcUrl = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com"): SealChain & { address: string; connection: Connection } {
  const connection = new Connection(rpcUrl, "confirmed");
  const payer = Keypair.fromSecretKey(loadSolanaSecretKey());
  return {
    address: payer.publicKey.toBase58(),
    connection,
    async write(memo) {
      if ((await connection.getGenesisHash()) !== DEVNET_GENESIS) throw new Error("SOLANA_RPC_URL isn't Solana devnet");
      const ix = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(memo, "utf8") });
      return sendAndConfirmTransaction(connection, new Transaction().add(ix), [payer], { commitment: "confirmed" });
    },
    async read(tx) {
      const t = await connection.getTransaction(tx, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      if (!t) return undefined;
      const memo = t.meta?.logMessages?.map(line => line.match(MEMO_PATTERN)?.[0]).find(Boolean);
      const status = await connection.getSignatureStatus(tx, { searchTransactionHistory: true });
      return { memo, finalized: status.value?.confirmationStatus === "finalized" };
    },
  };
}
