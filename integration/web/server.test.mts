import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildServer, DEMO_REQUEST } from './server.mts';
const headers = { host: 'localhost:4200', origin: 'http://localhost:5173' };
const directory = () => mkdtempSync(join(tmpdir(), 'qedi-web-test-'));
const input = (alternative = true) => ({request_id: randomUUID(), message: DEMO_REQUEST, alternative});
async function finish(app: Awaited<ReturnType<typeof buildServer>>, id: string) {
  for (let i=0; i<200; i++) {
    const value = (await app.inject({url:'/tasks/'+id, headers})).json();
    if(value.status !== 'running') return value;
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw new Error('task timed out');
}
test('HTTP task: bank decline at 104, model re-plans, one hold/capture, bound verified receipt; replay survives restart', async () => {
  const dir=directory(); let app=await buildServer({mode:'fixture',directory:dir});
  const body=input();
  try {
    const submissions=await Promise.all([1,2].map(()=>app.inject({method:'POST',url:'/chat',headers,payload:body})));
    assert.ok(submissions.every(r=>[200,202].includes(r.statusCode)));
    const result=await finish(app,body.request_id); assert.equal(result.status,'completed');
    const r=result.result.response;
    assert.equal(r.declined[0].total_tetri,10400); assert.equal(r.declined[0].simulator_hold_requests_when_decided,0);
    assert.notEqual(r.declined[0].cart_id,r.payment.cart_id);
    assert.equal(r.simulator.hold_requests_received,1); assert.equal(r.simulator.captures,1);
    assert.equal(r.payment.amount_tetri,9600); assert.equal(r.receipt.verified,true);
    for(const k of ['payment_id','cart_hash','amount_tetri','state']) assert.equal(r.receipt.envelope.payload[k],r.payment[k]);
    assert.equal((await app.inject({method:'POST',url:'/chat',headers,payload:{...body,alternative:false}})).statusCode,409);
    await app.close(); app=await buildServer({mode:'fixture',directory:dir});
    assert.deepEqual((await app.inject({method:'POST',url:'/chat',headers,payload:body})).json(),result);
  } finally {await app.close();}
});
test('HTTP no alternative: bank refuses, zero hold/capture, no payment or receipt',async()=>{
  const app=await buildServer({mode:'fixture',directory:directory()}); const body=input(false);
  try {
    await app.inject({method:'POST',url:'/chat',headers,payload:body});
    const {result}=await finish(app,body.request_id); const r=result.response;
    assert.equal(r.outcome,'not_purchased'); assert.equal(r.payment,null); assert.equal(r.receipt,null);
    assert.equal(r.declined[0].total_tetri,10400); assert.equal(r.simulator.hold_requests_received,0); assert.equal(r.simulator.captures,0);
    assert.match(r.reply.text,/[ა-ჰ]/); assert.equal(r.bank_calls.filter((c:any)=>c.tool==='request_payment').length,1);
  } finally {await app.close();}
});
test('durably accepted task after crash remains unknown without dispatch; foreign origin and arbitrary fixture request rejected',async()=>{
  const dir=directory(); const body=input();
  writeFileSync(join(dir,body.request_id+'.json'),JSON.stringify({request_id:body.request_id,fingerprint:'existing',status:'running'}));
  let calls=0;
  const app=await buildServer({mode:'fixture',directory:dir,execute:async()=>{calls++;throw new Error('must not run');}});
  try {
    assert.equal((await app.inject({url:'/tasks/'+body.request_id,headers})).json().status,'unknown');
    assert.equal((await app.inject({method:'POST',url:'/chat',headers,payload:body})).statusCode,409);
    assert.equal((await app.inject({method:'POST',url:'/chat',headers:{...headers,origin:'https://other.invalid'},payload:input()})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:'/chat',headers,payload:{...input(),message:'სხვა ნივთი'}})).statusCode,400);
    assert.equal(calls,0);
  }finally{await app.close();}
});
