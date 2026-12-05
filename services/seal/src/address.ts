// npm run address -w services/seal: the sealer's devnet address and balance. Asks the devnet faucet for 1 SOL
// when it's empty; the faucet is rate-limited, so fund it by hand at https://faucet.solana.com if that fails.
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { devnetChain } from "./devnet";

const { address, connection } = devnetChain();
const key = new PublicKey(address);
console.log(`Sealer address (devnet): ${address}`);
if ((await connection.getBalance(key)) < 0.01 * LAMPORTS_PER_SOL) {
  try {
    await connection.confirmTransaction(await connection.requestAirdrop(key, LAMPORTS_PER_SOL), "confirmed");
  } catch (err) {
    console.log(`The faucet refused (${(err as Error).message.slice(0, 80)}). Fund it at https://faucet.solana.com`);
  }
}
console.log(`Balance: ${(await connection.getBalance(key)) / LAMPORTS_PER_SOL} SOL`);
