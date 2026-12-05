// npm run address              → the sealer's devnet address (fund it at faucet.solana.com)
// npm run verify -- <tx> <root> → checks the root written in a devnet transaction
import { Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { RPC, explorerUrl, readSealedRoot, sealerKeypair } from "./solana.js";

const [cmd, a, b] = process.argv.slice(2);
const conn = new Connection(RPC, "confirmed");
if (cmd === "address") {
  const kp = sealerKeypair();
  console.log(`Sealer address (devnet): ${kp.publicKey.toBase58()}`);
  console.log(`Balance: ${(await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL} SOL`);
  console.log("Fund it at https://faucet.solana.com (Devnet) if the balance is 0.");
} else if (cmd === "verify" && a) {
  const r = await readSealedRoot(a, conn);
  console.log(r.root ? `Root on chain: ${r.root}${b ? (r.root === b ? "  ✓ matches" : "  ✗ does NOT match") : ""}` : "No Qedi seal found in this transaction");
  console.log(`Finalized: ${r.finalized}  ·  ${explorerUrl(a)}`);
} else {
  console.log("Usage: npm run address | npm run verify -- <tx> [root]");
}
