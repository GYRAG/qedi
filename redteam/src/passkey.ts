// MOCK: a software passkey, what a browser and an authenticator send to the bank, built by hand (P-256, "none"
// attestation), as in the bank's own passkeys.test.ts. Real: the customer's device (Touch ID, Windows Hello) through
// the browser's WebAuthn API at http://localhost:5173.

import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

export interface SoftPasskey {
  register(options: { challenge: string }): unknown;
  sign(options: { challenge: string }): unknown;
}

export function softPasskey(origin = "http://localhost:5173"): SoftPasskey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const credId = randomBytes(16);
  const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
  const bytes = (b: Buffer) => new Uint8Array(b);
  let counter = 0;
  const authData = (flags: number, rest = Buffer.alloc(0)) => {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(++counter);
    return Buffer.concat([sha("localhost"), Buffer.from([flags]), c, rest]);
  };
  const clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const UP = 0x01, UV = 0x04, AT = 0x40;
  return {
    register(options) {
      const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
        [1, 2], [3, -7], [-1, 1], [-2, bytes(Buffer.from(x!, "base64url"))], [-3, bytes(Buffer.from(y!, "base64url"))],
      ]));
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);
      const ad = authData(UP | UV | AT, Buffer.concat([Buffer.alloc(16), len, credId, Buffer.from(cose)]));
      const attestation = isoCBOR.encode(
        new Map<string, string | Uint8Array | Map<string, never>>([["fmt", "none"], ["attStmt", new Map<string, never>()], ["authData", bytes(ad)]]),
      );
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData("webauthn.create", options.challenge)), attestationObject: b64u(attestation), transports: ["internal"] },
      };
    },
    sign(options) {
      const ad = authData(UP | UV);
      const cd = clientData("webauthn.get", options.challenge);
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sign("sha256", Buffer.concat([ad, sha(cd)]), privateKey)) },
      };
    },
  };
}
