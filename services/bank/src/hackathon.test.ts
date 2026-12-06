import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app';
import { baseRule, makeDeps, item } from './test-helpers';
import { FIXTURE_RULE, fixtureRuleModel } from './ai/fixture-rule';
import { signedIn } from './test-passkey';

test('explicit demo mode never bypasses a registered passkey',async()=>{
  const previous=process.env.QEDI_DEMO_CONFIRMATION;process.env.QEDI_DEMO_CONFIRMATION='1';
  const k=makeDeps({savedCard:{rec_id:'rec_local',masked:'•••• 4417'}});const {app}=buildApp(k.deps);
  try {
    const b=await signedIn(app);const post=(url:string,payload:object={})=>b.post(url,payload);
    assert.equal((await post('/api/webauthn/register/options')).statusCode,501);
    // Fixture enrollment record: the authorization check must require its assertion, not bypass it.
    k.deps.db.prepare('INSERT INTO passkeys VALUES (?,?,?,?,?,?)').run('credential','cus_demo',Buffer.from('test-public-key'),0,'[]','2026-12-06T00:00:00Z');
    // With a passkey on file the demo shortcut is off: the normal route answers, and only a passkey sign-in adds another.
    assert.equal((await post('/api/webauthn/register/options')).json().error.code,'REAUTH_REQUIRED');
    await post('/api/cards/save');
    const result=await post('/api/rules',{rule:baseRule,agent_id:'agent_demo',agent_public_key:k.agentPublicKey});
    assert.equal(result.statusCode,401);assert.equal(result.json().error.code,'PASSKEY_REQUIRED');
    assert.equal((await app.inject('/api/demo')).json().confirmation,'passkey');
  } finally {await app.close();k.deps.db.close();if(previous===undefined)delete process.env.QEDI_DEMO_CONFIRMATION;else process.env.QEDI_DEMO_CONFIRMATION=previous;}
});

test('simulator card setup grants no authority; normal draft and confirmation create the key separately', async () => {
  const k=makeDeps({savedCard:{rec_id:'rec_local',masked:'•••• 4417'},ruleModel:fixtureRuleModel});
  const {app,bank}=buildApp(k.deps);
  try {
    const b=await signedIn(app);const post=(url:string,payload:object={})=>b.post(url,payload);
    assert.equal((await post('/api/rules/draft',{text:FIXTURE_RULE})).statusCode,409);
    assert.equal((await post('/api/cards/save')).statusCode,200);
    assert.equal(bank.listRules().length,0); assert.equal(k.rail.calls,0);
    const draft=(await post('/api/rules/draft',{text:FIXTURE_RULE})).json();
    assert.equal(draft.rule.per_order_max_tetri,10000); assert.equal(draft.rule.total_budget_tetri,50000);
    const grant=await post('/api/rules',{rule:draft.rule,agent_id:'agent_demo',agent_public_key:k.agentPublicKey});
    assert.equal(grant.statusCode,200); assert.equal(bank.listRules().length,1);
    const removed=await post('/api/cards/demo-card/remove');
    assert.deepEqual(removed.json().stopped_keys,[grant.json().key_id]);
    assert.equal(bank.listRules()[0].key.status,'revoked');
  } finally {await app.close(); k.deps.db.close();}
});

test('receipt endpoint verifies the bank signature and payment/cart binding; tampering fails',async()=>{
  const k=makeDeps(); const {app,bank}=buildApp(k.deps);
  try {
    const grant=bank.createRule({rule:baseRule,agent_id:'agent_demo',agent_public_key:k.agentPublicKey});
    const decision=await bank.requestPayment(grant.key_id,k.request(k.makeCart([item('food',9600)])));
    const payment=bank.listPayments().find(p=>p.id===decision.payment_id)!;
    const receipt=payment.receipts.at(-1)!;
    const read=()=>app.inject({method:'GET',url:`/api/demo/receipts/${receipt.payload.id}/verify`});
    const seal=(await app.inject(`/api/receipts/${receipt.payload.id}/verify`)).json();
    assert.deepEqual(seal,{ok:false,merkle_root:null,solana_tx:null,seal:'pending'},'the canonical seal route remains owned by the bank');
    const valid=(await read()).json();
    assert.equal(valid.ok,true); assert.equal(valid.signature_valid,true); assert.equal(valid.binding_valid,true);
    assert.equal(valid.seal,'pending'); assert.equal(valid.solana_tx,'');
    receipt.payload.amount_tetri=10400;
    k.deps.db.prepare('UPDATE receipts SET signed=? WHERE id=?').run(JSON.stringify(receipt),receipt.payload.id);
    const tampered=(await read()).json();
    assert.equal(tampered.ok,false); assert.equal(tampered.signature_valid,false); assert.equal(tampered.binding_valid,false);
  } finally {await app.close(); k.deps.db.close();}
});
