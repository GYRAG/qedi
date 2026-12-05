// Creates shop-key.pem (the hosted shop's Ed25519 signing key) once. Gitignored; uploaded only with `vercel deploy`.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

if (existsSync("shop-key.pem")) console.log("shop-key.pem already exists");
else {
  writeFileSync("shop-key.pem", generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }));
  console.log("created shop-key.pem (sandbox signing key, do not commit)");
}
