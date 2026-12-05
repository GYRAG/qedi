import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { test } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { hashOf } from "@qedi/shared/node";
import { createBank } from "./bank";
import { MIN, T0, baseRule, item, makeDeps, setup } from "./test-helpers";

// A software passkey: what a browser and an authenticator send, built by hand (P-256, "none" attestation).
function authenticator(origin = "http://localhost:5173") {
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
  const clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const UP = 0x01, UV = 0x04, AT = 0x40;
  return {
    register(options: { challenge: string }) {
      const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
        [1, 2], [3, -7], [-1, 1], [-2, bytes(Buffer.from(x!, "base64url"))], [-3, bytes(Buffer.from(y!, "base64url"))],
      ]));
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const ad = authData(UP | UV | AT, Buffer.concat([Buffer.alloc(16), len, credId, Buffer.from(cose)]));
      const attestation = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, never>>([["fmt", "none"], ["attStmt", new Map<string, never>()], ["authData", bytes(ad)]]));
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData("webauthn.create", options.challenge)), attestationObject: b64u(attestation), transports: ["internal"] },
      };
    },
    sign(options: { challenge: string }, verified = true) {
      const ad = authData(verified ? UP | UV : UP);
      const cd = clientData("webauthn.get", options.challenge);
      return {
        id: b64u(credId), rawId: b64u(credId), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sign("sha256", Buffer.concat([ad, sha(cd)]), privateKey)) },
      };
    },
  };
}

async function registerPasskey(bank: ReturnType<typeof createBank>) {
  const passkey = authenticator();
  assert.deepEqual(await bank.webauthn.registerVerify(passkey.register(await bank.webauthn.registerOptions())), { ok: true });
  return passkey;
}

test("once the customer has a passkey, a rule needs it, over the exact grant shown, once and within 5 minutes", async () => {
  const k = makeDeps();
  const bank = createBank(k.deps);
  const grant = { rule: { ...baseRule }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey };
  const options = (g: object = grant) => bank.webauthn.signOptions({ purpose: "rule", hash: hashOf(g) });

  await assert.rejects(options(), { code: "NO_PASSKEY" });
  const passkey = await registerPasskey(bank);
  await assert.rejects(bank.webauthn.registerOptions(), { code: "PASSKEY_EXISTS" });   // nobody else adds a passkey

  await assert.rejects(bank.confirmRule(grant), { code: "PASSKEY_REQUIRED" });
  assert.throws(() => bank.createRule(grant), { code: "PASSKEY_REQUIRED" });
  const assertion = passkey.sign(await options());
  const bigger = { ...grant, rule: { ...baseRule, period: { kind: "month", budget_tetri: 900_000 } } };
  await assert.rejects(bank.confirmRule({ ...bigger, assertion }), { code: "PASSKEY_INVALID" });           // not the rule shown
  await assert.rejects(bank.confirmRule({ ...grant, assertion: passkey.sign(await options(), false) }), { code: "PASSKEY_INVALID" });   // no user verification

  const { rule_id, key_id } = await bank.confirmRule({ ...grant, assertion });
  const stored = k.deps.db.prepare("SELECT subject_id, shown, assertion FROM passkey_challenges WHERE used_at IS NOT NULL AND purpose = 'rule'").get() as Record<string, string>;
  assert.equal(stored.subject_id, rule_id);
  assert.equal(stored.shown, bank.listRules()[0].summary);
  assert.equal(JSON.parse(stored.assertion).response.signature, assertion.response.signature);
  assert.ok(!JSON.stringify(bank.recentEvents()).includes(assertion.response.signature));   // never in the audit feed

  bank.revokeKey(key_id);
  await assert.rejects(bank.confirmRule({ ...grant, assertion }), { code: "PASSKEY_INVALID" });           // replay
  const late = passkey.sign(await options());
  k.setNow(new Date(T0.getTime() + 6 * MIN));
  await assert.rejects(bank.confirmRule({ ...grant, assertion: late }), { code: "PASSKEY_INVALID" });     // expired
});

test("a yes to an approval needs the passkey over that approval's grant; a replay or another cart's assertion is refused", async () => {
  const s = setup({ rule: { over_limit: "ask", per_order_max_tetri: 400 } });   // created before any passkey: the fallback
  const passkey = await registerPasskey(s.bank);
  const asked = await s.pay(s.request(s.makeCart([item("food", 450)])));
  const [a] = s.bank.listApprovals();
  assert.equal(a.id, asked.approval_id);

  await assert.rejects(s.bank.answerApproval(a.id, { approve: true }), { code: "PASSKEY_REQUIRED" });
  await assert.rejects(s.bank.webauthn.signOptions({ purpose: "approval", hash: hashOf({ ...a.grant, amount_tetri: 1 }) }), { code: "NOT_FOUND" });
  const yes = passkey.sign(await s.bank.webauthn.signOptions({ purpose: "approval", hash: hashOf(a.grant) }));
  assert.equal((await s.bank.answerApproval(a.id, { approve: true, assertion: yes })).status, "approved");
  await assert.rejects(s.bank.answerApproval(a.id, { approve: true, assertion: yes }), { code: "PASSKEY_INVALID" });

  await s.pay(s.request(s.makeCart([item("food", 450, 2)])));
  const [b] = s.bank.listApprovals();
  await assert.rejects(s.bank.answerApproval(b.id, { approve: true, assertion: yes }), { code: "PASSKEY_INVALID" });   // a changed cart
  assert.equal((await s.bank.answerApproval(b.id, { approve: false })).status, "declined");                           // a no needs no passkey
  assert.equal(s.rail.calls, 1);
});
