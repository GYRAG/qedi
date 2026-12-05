import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KEYS_DIR, KEY_IDS } from "./keys";
import { publicKeyToB64u } from "./sign";

mkdirSync(KEYS_DIR, { recursive: true });
for (const id of [...KEY_IDS, "solana_sealer"]) {
  const file = join(KEYS_DIR, id + ".json");
  if (existsSync(file)) {
    console.log(`skip ${id} (exists)`);
    continue;
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyB64u = publicKeyToB64u(publicKey);
  let record;
  if (id === "solana_sealer") {
    const seed = Buffer.from(privateKey.export({ format: "jwk" }).d!, "base64url");
    record = [...seed, ...Buffer.from(publicKeyB64u, "base64url")];
  } else {
    record = { id, publicKeyB64u, privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }) };
  }
  writeFileSync(file, JSON.stringify(record) + "\n", { flag: "wx", mode: 0o600 });
  console.log(`${id} ${publicKeyB64u}`);
}
