// Run against `npm run demo -- --fixture --demo-confirmation` in a fresh checkout.
// HTTP automation complements (does not substitute for) the recorded manual browser smoke.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { loadKeys, verify, hashOf, type Cart, type Signed } from '@qedi/shared/node';
import { connectBank } from '../../services/agent/src/bank-client.ts';
import { signedPaymentRequest } from '../../services/agent/src/payment.ts';
import { DEMO_BASKET } from '../../services/shops/src/catalog.ts';
import { FIXTURE_RULE } from '../../services/bank/src/ai/fixture-rule.ts';
const output=new URL('./output/',import.meta.url);
const runtime=JSON.parse(readFileSync(new URL('runtime.json',output),'utf8'));
assert.equal(runtime.agent_mode,'fixture'); assert.equal(runtime.demo_confirmation,true);
const base=runtime.urls.web; // same Vite proxy and endpoints as the browser
// Customer routes need a signed-in session (prototype sign-in): the demo button, once.
let cookie='';
async function json(path:string,body?:unknown) {
  if(!cookie) cookie=(await fetch(base+'/api/session/demo',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).headers.get('set-cookie')!.split(';')[0];
  const r=await fetch(base+path,body===undefined?{headers:{cookie}}:{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});
  assert.equal(r.status,200,path); return r.json() as Promise<any>;
}
const stats=()=>json('/api/demo/stats');
const payments=()=>json('/api/payments');
const remaining=async()=>(await json('/api/rules'))[0].remaining.total_tetri;
const report:any={runtime,model:'scripted fixture',scenarios:[]};
assert.equal((await payments()).length,0,'Use fresh state'); assert.equal((await stats()).execution,0);
await json('/api/cards/save',{});
assert.equal((await json('/api/rules')).length,0,'Linking grants no spending authority');
const draft=await json('/api/rules/draft',{text:FIXTURE_RULE});
const identity=await json('/agent/identity');
const grant=await json('/api/rules',{rule:draft.rule,agent_id:identity.agent_id,agent_public_key:identity.public_key});
await json('/agent/key',{key_id:grant.key_id,secret:grant.secret});
const client=await connectBank(grant.secret,runtime.urls.bank+'/mcp');
const message='კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.';
async function chat(id:string,request=message){
  const r=await fetch(base+'/agent/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:request,request_id:id})});
  assert.equal(r.status,200);return (await r.text()).split('\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
}
async function record(name:string,id:string,before:any,events?:any[]) {
  const p=(await payments()).find((x:any)=>x.id===id); const receipt=p.receipts.at(-1);
  const valid=verify(receipt,'qedi/receipt/v1',loadKeys('bank').publicKey);
  assert.ok(valid); assert.deepEqual([receipt.payload.payment_id,receipt.payload.cart_hash,receipt.payload.amount_tetri,receipt.payload.state],[p.id,hashOf(p.cart),p.amount_tetri,p.state]);
  const counts=await stats();
  const row={scenario:name,payment_id:id,state:p.state,amount_tetri:p.amount_tetri,cart_id:p.cart.id,cart_hash:hashOf(p.cart),receipt,signature_valid:valid,
    remaining_tetri:await remaining(),provider_delta:{hold:counts.execution-before.execution,capture:counts.completion-before.completion,cancel:counts.cancel-before.cancel},events};
  report.scenarios.push(row); return row;
}
try {
  // Independently exercise Qedi's over-limit gate; the scripted shopping model compares quotes before payment.
  const a=await client.call('create_cart',{shop_id:'shop_a',items:DEMO_BASKET});assert.ok(a.ok);
  assert.equal((a.data as Signed<Cart>).payload.total_tetri,10400);
  const over=await client.call('request_payment',signedPaymentRequest(a.data as Signed<Cart>,loadKeys('agent_demo').privateKey) as any);assert.ok(over.ok);
  assert.equal((over.data as any).status,'declined');assert.ok((over.data as any).reasons.includes('OVER_PER_ORDER'));
  assert.equal((await stats()).execution,0);
  report.over_limit={decision:over.data,provider_holds:0,total_tetri:10400};
  let before=await stats();const first=await chat('success');
  const id=first.find((e:any)=>e.type==='decision').data.payment_id;
  let held=await record('success-held',id,before,first);assert.equal(held.state,'held');assert.deepEqual(held.provider_delta,{hold:1,capture:0,cancel:0});
  assert.equal(held.amount_tetri,9320);
  await json(`/api/demo/payments/${id}/deliver`,{});
  const captured=await record('success-captured',id,before);assert.equal(captured.state,'captured');assert.deepEqual(captured.provider_delta,{hold:1,capture:1,cancel:0});assert.equal(captured.remaining_tetri,40680);
  const snapshot=await stats();assert.deepEqual(await chat('success'),first);await json(`/api/demo/payments/${id}/deliver`,{});
  assert.deepEqual(await stats(),snapshot);assert.equal(await remaining(),40680);report.retry={same_task:true,provider_counts: snapshot,remaining_tetri:40680};
  before=await stats();const cancelEvents=await chat('cancel');const cancelId=cancelEvents.find((e:any)=>e.type==='decision').data.payment_id;
  await json(`/api/payments/${cancelId}/cancel`,{});const canceled=await record('cancellation',cancelId,before,cancelEvents);
  assert.equal(canceled.state,'released');assert.deepEqual(canceled.provider_delta,{hold:1,capture:0,cancel:1});assert.equal(canceled.remaining_tetri,40680);
  for(const outcome of ['drop','drop_no_callback']){
    before=await stats();await json('/api/demo/next',{outcome});const events=await chat(outcome);const paymentId=events.find((e:any)=>e.type==='decision').data.payment_id;
    const end=Date.now()+5000; let p=(await payments()).find((p:any)=>p.id===paymentId);
    if(outcome==='drop')while(p.state!=='held' && Date.now()<end){await delay(25);p=(await payments()).find((p:any)=>p.id===paymentId);}
    assert.ok(p.receipts.some((r:any)=>r.payload.state==='unknown'));
    const initial=await record(outcome,paymentId,before,events);
    assert.equal(initial.state,outcome==='drop'?'held':'unknown');assert.deepEqual(initial.provider_delta,{hold:1,capture:0,cancel:0});
    const heldBudget=await remaining();await chat(outcome);assert.equal((await stats()).execution,before.execution+1);assert.equal(await remaining(),heldBudget);
    if(outcome==='drop_no_callback'){
      assert.equal((await stats()).callbacks,before.callbacks);
      const unsupported=await fetch(base+`/api/payments/${paymentId}/reconcile`,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({outcome:'declined'})});
      assert.equal(unsupported.status,400);assert.equal((await unsupported.json() as any).error.code,'INVALID_REQUEST');
      assert.equal((await payments()).find((p:any)=>p.id===paymentId).state,'unknown');assert.equal(await remaining(),heldBudget);
      report.missing_reference={http_status:400,state:'unknown',reservation_preserved:true};
      const evidence=await json(`/api/demo/payments/${paymentId}/evidence`);
      assert.equal(evidence.payment_id,paymentId);assert.equal(evidence.amount_tetri,9320);
      await json(`/api/payments/${paymentId}/reconcile`,{outcome:'held',tbc_pay_id:evidence.tbc_pay_id});
      const after=await record('checked-reconciliation',paymentId,before);assert.equal(after.state,'held');assert.equal(after.remaining_tetri,heldBudget);
    }
  }
  before=await stats();const lower=await chat('lower-budget','კვირის კალათა მიყიდე, მიწოდებიანად 90 ლარამდე.');
  assert.equal(lower.filter((e:any)=>e.type==='decision').length,0);assert.equal((await stats()).execution,before.execution);
  report.lower_budget={events:lower,provider_holds:0};
  const freshCart=await client.call('create_cart',{shop_id:'shop_b',items:DEMO_BASKET});assert.ok(freshCart.ok);
  const freshRequest=signedPaymentRequest(freshCart.data as Signed<Cart>,loadKeys('agent_demo').privateKey);
  await json(`/api/keys/${grant.key_id}/revoke`,{});
  const c=await client.call('request_payment',freshRequest as any);
  assert.ok(!c.ok || (c.data as any).reasons.includes('KEY_REVOKED'));assert.equal((await stats()).execution,before.execution);
  report.revoked={blocked:true,new_provider_holds:0};
  writeFileSync(new URL('customer-result.json',output),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,scenarios:report.scenarios.map(({scenario,state,amount_tetri,provider_delta,remaining_tetri}:any)=>({scenario,state,amount_tetri,provider_delta,remaining_tetri})),retry:report.retry,revoked:report.revoked},null,2));
} finally {await client.close();}
