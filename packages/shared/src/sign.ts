import { createPublicKey, sign as signBytes, verify as verifyBytes, type KeyObject } from "node:crypto";
import { canonical } from "./canonical";
import { DOMAINS, type Domain, type Signed } from "./types";

export function publicKeyFromB64u(s: string): KeyObject {
  const bytes = Buffer.from(s, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== s) {
    throw new Error("Expected a base64url Ed25519 public key");
  }
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: s }, format: "jwk" });
}

export function publicKeyToB64u(k: KeyObject): string {
  if (k.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 key");
  return k.export({ format: "jwk" }).x!;
}

export function sign<T>(domain: Domain, payload: T, signer: string, privateKey: KeyObject): Signed<T> {
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 private key");
  const data = Buffer.from(canonical({ domain, payload }));
  const sig = signBytes(null, data, privateKey).toString("base64url");
  return { domain, payload, signer, sig };
}

export function verify<T>(signed: Signed<T>, expected: Domain, publicKey: KeyObject | string): boolean {
  try {
    const { domain, payload, sig } = signed;
    if (!DOMAINS.includes(domain) || domain !== expected) return false;
    const key = typeof publicKey === "string" ? publicKeyFromB64u(publicKey) : publicKey;
    const signature = Buffer.from(sig, "base64url");
    if (key.asymmetricKeyType !== "ed25519" || signature.length !== 64 || signature.toString("base64url") !== sig) {
      return false;
    }
    return verifyBytes(null, Buffer.from(canonical({ domain, payload })), key, signature);
  } catch {
    return false;
  }
}
