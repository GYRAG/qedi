import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { publicKeyToB64u } from '@qedi/shared/node';
import { ChatJobs } from './jobs';
import { buildAgentApp } from './server';

test('chat job persists replay and conflicts; an interrupted task stays unresolved after reopen', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'qedi-jobs-')), 'jobs.json');
  let jobs = new ChatJobs(file);
  assert.equal(jobs.begin('request_one', 'key_one', 'weekly basket').kind, 'new');
  jobs = new ChatJobs(file);
  assert.equal(jobs.begin('request_one', 'key_one', 'weekly basket').kind, 'unresolved');
  assert.equal(jobs.begin('request_one', 'key_one', 'changed basket').kind, 'conflict');
  assert.equal(jobs.begin('request_one', 'key_other', 'weekly basket').kind, 'conflict');
  jobs.finish('request_one', [{ type: 'done', text: 'complete' }]);
  assert.deepEqual(new ChatJobs(file).begin('request_one', 'key_one', 'weekly basket'), { kind: 'replay', events: [{ type: 'done', text: 'complete' }] });
  assert.ok(!readFileSync(file, 'utf8').includes('key_one'));
  assert.equal(jobs.begin('__proto__', 'key_one', 'test').kind, 'new');
});

test('normal chat endpoint replays without running the model/MCP again; errors cannot expose credentials', async t => {
  const keys = generateKeyPairSync('ed25519'); let calls = 0; let connects = 0;
  const app = buildAgentApp({ agent_id: 'agent_demo', publicKeyB64u: publicKeyToB64u(keys.publicKey), privateKey: keys.privateKey }, {
    model: async () => { calls++; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'დასრულდა' }] }; },
    connect: async () => { connects++; return { close: async () => {}, listTools: async () => [], call: async () => { throw new Error('unused'); } }; },
  });
  t.after(() => app.close());
  await app.inject({ method: 'POST', url: '/key', payload: { key_id: 'key_demo', secret: 'agk_test_only' } });
  const send = (message = 'დავალება') => app.inject({ method: 'POST', url: '/chat', payload: { request_id: 'request_demo', message } });
  const first = await send(); assert.equal(first.statusCode, 200); assert.ok(first.body.includes('დასრულდა'));
  assert.equal((await send()).body, first.body); assert.equal(calls, 1); assert.equal(connects, 1);
  assert.equal((await send('სხვა კალათა')).statusCode, 409); assert.equal(calls, 1);
  const bad = buildAgentApp({ agent_id: 'agent_demo', publicKeyB64u: publicKeyToB64u(keys.publicKey), privateKey: keys.privateKey }, {
    connect: async () => { throw new Error('Bearer SECRET_MUST_NOT_APPEAR'); }, model: async () => { throw new Error('unused'); },
  });
  t.after(() => bad.close());
  await bad.inject({ method: 'POST', url: '/key', payload: { key_id: 'key_test', secret: 'agk_test_only' } });
  const error = await bad.inject({ method: 'POST', url: '/chat', payload: { message: 'test', request_id: 'request_error' } });
  assert.ok(error.body.includes('AGENT_UNAVAILABLE')); assert.ok(!error.body.includes('SECRET_MUST_NOT_APPEAR'));
});
