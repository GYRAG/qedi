import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf } from "@qedi/shared/node";
import { createBank } from "./bank";
import { softwarePasskey } from "./test-passkey";
import { MIN, T0, baseRule, item, makeDeps, setup } from "./test-helpers";

/** Signs the demo customer in and adds a passkey from that fresh session. */
async function registerPasskey(bank: ReturnType<typeof createBank>) {
  const passkey = softwarePasskey();
  const { session } = bank.account.demoSignIn();
  const added = await bank.webauthn.registerVerify(session, passkey.register(await bank.webauthn.registerOptions(session)));
  assert.deepEqual(added, { ok: true, credential_id: passkey.id });
  return passkey;
}

test("once the customer has a passkey, a rule needs it, over the exact grant shown, once and within 5 minutes", async () => {
  const k = makeDeps();
  const bank = createBank(k.deps);
  const grant = { rule: { ...baseRule }, agent_id: "agent_demo", agent_public_key: k.agentPublicKey };
  const options = (g: object = grant) => bank.webauthn.signOptions({ purpose: "rule", hash: hashOf(g) });

  await assert.rejects(options(), { code: "NO_PASSKEY" });
  const passkey = await registerPasskey(bank);
  await assert.rejects(bank.webauthn.registerOptions(undefined), { code: "SIGN_IN_REQUIRED" });   // nobody signed out adds a passkey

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
