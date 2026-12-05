import { createPrivateKey } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publicKeyFromB64u } from "./sign";

export const KEYS_DIR = fileURLToPath(new URL("../../../.keys/", import.meta.url));
export const KEY_IDS = ["bank", "shop_a", "shop_b", "shop_c", "agent_demo"] as const;

export function loadKeys(id: string) {
  if (!KEY_IDS.some(keyId => keyId === id)) throw new Error("Unknown key id");
  let json: string;
  try {
    json = readFileSync(join(KEYS_DIR, id + ".json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Missing key for ${id}. Run npm run keys`);
    }
    throw error;
  }
  const { publicKeyB64u, privateKeyPem } = JSON.parse(json) as {
    publicKeyB64u: string;
    privateKeyPem: string;
  };
  return { id, publicKey: publicKeyFromB64u(publicKeyB64u), privateKey: createPrivateKey(privateKeyPem), publicKeyB64u };
}

// Solana CLI format (64 bytes: seed + public key), for Keypair.fromSecretKey().
export function loadSolanaSecretKey(): Uint8Array {
  const file = join(KEYS_DIR, "solana_sealer.json");
  if (!existsSync(file)) throw new Error("Missing key for solana_sealer. Run npm run keys");
  return Uint8Array.from(JSON.parse(readFileSync(file, "utf8")) as number[]);
}
