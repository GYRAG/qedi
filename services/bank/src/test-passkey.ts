import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

// A software passkey for tests: what a browser and an authenticator send, built by hand (P-256, "none" attestation).
// `origin` is the page the browser says it ran on; the bank only accepts the Qedi app's origin.
export function softwarePasskey(origin = "http://localhost:5173") {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const credId = randomBytes(16);
  const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
  const bytes = (b: Buffer) => new Uint8Array(b);
  let counter = 0;
  const authData = (flags: number, rest = Buffer.alloc(0)) => {
    const c = Buffer.alloc(4); c.writeUInt32BE(++counter);
    return Buffer.concat([sha("localhost"), Buffer.from([flags]), c, rest]);
  };
  const clientData = (type: string, challenge: string, from: string) => Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  const UP = 0x01, UV = 0x04, AT = 0x40;
  return {
    id: b64u(credId),
    register(options: { challenge: string }, from = origin) {
      const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
        [1, 2], [3, -7], [-1, 1], [-2, bytes(Buffer.from(x!, "base64url"))], [-3, bytes(Buffer.from(y!, "base64url"))],
      ]));
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const ad = authData(UP | UV | AT, Buffer.concat([Buffer.alloc(16), len, credId, Buffer.from(cose)]));
      const attestation = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, never>>([["fmt", "none"], ["attStmt", new Map<string, never>()], ["authData", bytes(ad)]]));
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData("webauthn.create", options.challenge, from)), attestationObject: b64u(attestation), transports: ["internal"] },
      };
    },
    sign(options: { challenge: string }, verified = true, from = origin) {
      const ad = authData(verified ? UP | UV : UP);
      const cd = clientData("webauthn.get", options.challenge, from);
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sign("sha256", Buffer.concat([ad, sha(cd)]), privateKey)) },
      };
    },
  };
}

type InjectApp = { inject(opts: { method: "GET" | "POST"; url: string; payload?: unknown; headers?: Record<string, string> }): Promise<{ statusCode: number; headers: Record<string, unknown>; json(): any }> };

/** What a browser does with the session cookie: keeps what the bank sets and sends it back. */
export function browser(app: InjectApp, origin?: string) {
  let jar: string | undefined;
  async function send(method: "GET" | "POST", url: string, payload?: unknown) {
    const headers: Record<string, string> = { ...(jar ? { cookie: jar } : {}), ...(origin ? { origin } : {}) };
    const res = await app.inject({ method, url, headers, ...(method === "POST" ? { payload: payload ?? {} } : {}) });
    const set = res.headers["set-cookie"];
    if (set) {
      const pair = String(Array.isArray(set) ? set[0] : set).split(";")[0];
      jar = pair.endsWith("=") ? undefined : pair;
    }
    return res;
  }
  return {
    get: (url: string) => send("GET", url),
    post: (url: string, body?: unknown) => send("POST", url, body),
    get cookie() { return jar; },
    set cookie(value: string | undefined) { jar = value; },
  };
}

/** A browser that signed in with the demo button. */
export async function signedIn(app: InjectApp) {
  const b = browser(app);
  const res = await b.post("/api/session/demo");
  if (res.statusCode !== 200) throw new Error(`demo sign-in failed: ${res.statusCode}`);
  return b;
}
