import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

// MOCK: npm/cargo probes replace service startup and build. Real: run-web.ps1 plus the
// actual Node dotenv loader and launcher run unchanged. No Anthropic/network call is made.
function probe(t: { after: (fn: () => void) => void }, options: { fileKey?: string; terminalKey?: string; live?: boolean; tbc?: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'qedi-launcher-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
    assert.ok(basename(dir).startsWith('qedi-launcher-test-'));
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, 'integration/web'), { recursive: true });
  mkdirSync(join(dir, 'node_modules'));
  mkdirSync(join(dir, 'tools'));
  copyFileSync(new URL('../../run-web.ps1', import.meta.url), join(dir, 'run-web.ps1'));
  copyFileSync(new URL('./launch.mjs', import.meta.url), join(dir, 'integration/web/launch.mjs'));
  const output = join(dir, 'probe.json');
  if (options.fileKey !== undefined) writeFileSync(join(dir, '.env'), `ANTHROPIC_API_KEY="${options.fileKey}"\nTBC_MODE=${options.tbc ?? 'mock'}\n`);
  const expected = options.terminalKey ?? options.fileKey ?? '';
  const fingerprint = createHash('sha256').update(expected).digest('hex');
  writeFileSync(join(dir, 'tools/cargo.ps1'), 'Set-Content -LiteralPath $env:QEDI_PROBE_BUILD -Value built\nexit 0\n');
  writeFileSync(join(dir, 'tools/npm.cmd'), '@echo off\r\nnode "%~dp0probe.cjs" %*\r\n');
  writeFileSync(join(dir, 'tools/probe.cjs'), `const {writeFileSync}=require('node:fs'); const {createHash}=require('node:crypto');
    writeFileSync(process.env.QEDI_PROBE_OUTPUT, JSON.stringify({
      key_matches: createHash('sha256').update(process.env.ANTHROPIC_API_KEY || '').digest('hex')===process.env.QEDI_PROBE_HASH,
      args:process.argv.slice(2), tbc:process.env.TBC_MODE || null
    }));`);
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ANTHROPIC_API_KEY; delete env.TBC_MODE; delete env.NODE_OPTIONS;
  if (options.terminalKey !== undefined) env.ANTHROPIC_API_KEY=options.terminalKey;
  if (options.tbc !== undefined) env.TBC_MODE=options.tbc;
  // Windows environment names are case-insensitive; do not introduce duplicate Path/PATH keys.
  const pathKey=Object.keys(env).find(k=>k.toLowerCase()==='path') ?? 'PATH';
  env[pathKey]=join(dir,'tools')+';'+(env[pathKey] || '');
  Object.assign(env, {QEDI_PROBE_OUTPUT:output,QEDI_PROBE_HASH:fingerprint,QEDI_PROBE_BUILD:join(dir,'build.txt')});
  const run=spawnSync('pwsh',['-NoProfile','-File',join(dir,'run-web.ps1'),...(options.live===false?[]:['-Live'])],{env,encoding:'utf8',timeout:20000,windowsHide:true});
  const text=(run.stdout || '')+(run.stderr || '');
  for(const key of [options.fileKey,options.terminalKey]) if(key?.trim()) assert.ok(!text.includes(key),'No credential value in output');
  return {status:run.status,text,result:existsSync(output)?JSON.parse(readFileSync(output,'utf8')):undefined,built:existsSync(join(dir,'build.txt'))};
}
const windows={skip:process.platform!=='win32'};
test('web -Live reads the root .env and passes its quoted value to the npm child without logging it',windows,t=>{
  const r=probe(t,{fileKey:'fixture#='+randomUUID()});
  assert.equal(r.status,0,r.text); assert.equal(r.result.key_matches,true); assert.deepEqual(r.result.args,['run','dev:live']); assert.equal(r.result.tbc,'mock');
});
test('PowerShell environment wins over the .env value',windows,t=>{
  const r=probe(t,{fileKey:'file-'+randomUUID(),terminalKey:'terminal-'+randomUUID()});
  assert.equal(r.status,0,r.text); assert.equal(r.result.key_matches,true);
});
test('missing live key fails before build/npm/API with the root .env location',windows,t=>{
  const r=probe(t,{}); assert.equal(r.status,2); assert.match(r.text,/Live mode needs ANTHROPIC_API_KEY/); assert.match(r.text,/\.env/); assert.equal(r.built,false); assert.equal(r.result,undefined);
});
test('blank live key is rejected and unsafe provider mode cannot start',windows,t=>{
  const empty=probe(t,{fileKey:'   '}); assert.equal(empty.status,2); assert.equal(empty.built,false);
  const bank=probe(t,{fileKey:'fixture-'+randomUUID(),tbc:'production'}); assert.equal(bank.status,2); assert.match(bank.text,/TBC_MODE=mock/); assert.equal(bank.built,false);
});
test('offline mode requires no key and starts only the default fixture script',windows,t=>{
  const r=probe(t,{live:false}); assert.equal(r.status,0,r.text); assert.equal(r.result.key_matches,true); assert.deepEqual(r.result.args,['run','dev']);
});
