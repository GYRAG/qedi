// Isolated diagnostic launcher. Run in a fresh disposable checkout, never a team's working copy.
import assert from 'node:assert/strict';
import { isolatePorts } from './ports.mts';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { PORTS, URLS, loadKeys } from '@qedi/shared/node';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const output = fileURLToPath(new URL('./output/', import.meta.url));
assert.ok(!process.env.TBC_MODE || process.env.TBC_MODE === 'mock', 'Only TBC_MODE=mock is allowed');
process.env.TBC_MODE = 'mock';
process.env.VITE_QEDI_API = 'live';
process.env.AGENT_MODE = process.argv.includes('--fixture') ? 'fixture' : 'live';
process.env.QEDI_DEMO_CONFIRMATION = process.argv.includes('--demo-confirmation') ? '1' : '0';
// An optional LOCAL file is read into server memory only, never copied or sent to Vite.
const envIndex = process.argv.indexOf('--env-file');
if (!process.env.ANTHROPIC_API_KEY && envIndex >= 0) {
  process.env.ANTHROPIC_API_KEY = parseEnv(readFileSync(process.argv[envIndex + 1], 'utf8')).ANTHROPIC_API_KEY;
}
assert.ok(process.env.AGENT_MODE === 'fixture' || process.env.ANTHROPIC_API_KEY,
  'Live mode needs ANTHROPIC_API_KEY in the server environment or --env-file C:\\path\\to\\.env. Use --fixture for a labeled offline rehearsal.');
assert.ok(!existsSync(repo + 'data/qedi.db'), 'Use a fresh disposable checkout: data/qedi.db already exists');
for (const id of ['bank', 'shop_a', 'shop_b', 'shop_c', 'agent_demo']) loadKeys(id);
mkdirSync(output, { recursive: true });
await isolatePorts();
// Passkeys bind to localhost; preserve that origin even on isolated ports.
URLS.web = `http://localhost:${PORTS.web}`;
const record = (value: unknown) => appendFileSync(output + 'trace.jsonl', JSON.stringify(value) + '\n');
const originalFetch = globalThis.fetch;
let sequence = 0;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  let body: any; try { body = JSON.parse(String(init?.body)); } catch {}
  const model = url === 'https://api.anthropic.com/v1/messages' || url.startsWith('https://api.anthropic.com/v1/messages?');
  const mcp = new URL(url).pathname === '/mcp' && body?.method === 'tools/call';
  const id = ++sequence;
  if (model) record({ id, kind: 'model_request', model: body.model,
    tool_results: body.messages?.flatMap((m: any) => Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_result').map((b: any) => b.tool_use_id) : []) });
  if (mcp) record({ id, kind: 'mcp_request', url, rpc_id: body.id, tool: body.params.name,
    // Allowlist: never log bearer secrets, funding references or arbitrary MCP inputs.
    arguments: ['create_cart', 'create_checkout', 'search_products', 'place_order'].includes(body.params.name) ? body.params.arguments : undefined });
  const response = await originalFetch(input, init);
  if (model) {
    const data = await response.clone().json() as any;
    record({ id, kind: 'model_response', status: response.status, model: data.model, stop_reason: data.stop_reason,
      content: data.content?.filter((b: any) => b.type === 'text' || b.type === 'tool_use'), error: data.error?.message });
  }
  if (mcp) record({ id, kind: 'mcp_response', rpc_id: body.id, tool: body.params.name, status: response.status });
  return response;
};
const { mockRail } = await import('../../services/bank/src/ports.ts');
const originalMock = mockRail.executeHold.bind(mockRail);
mockRail.executeHold = async p => { record({ kind: 'rail_call', implementation: 'mockRail', payment_id: p.payment_id, amount_tetri: p.amount_tetri }); return originalMock(p); };
const { TbcRail } = await import('../../services/bank/src/rails/rail.ts');
const originalHold = TbcRail.prototype.executeHold;
TbcRail.prototype.executeHold = async function(p) { record({ kind: 'rail_call', implementation: 'TbcRail', payment_id: p.payment_id, amount_tetri: p.amount_tetri }); return originalHold.call(this, p); };
await import('../../services/bank/src/rails/mock-tbc.ts');
await import('../../services/bank/src/index.ts');
const storefrontIndex = process.argv.indexOf('--tech-shop');
if (storefrontIndex >= 0) {
  assert.ok(process.argv[storefrontIndex + 1], '--tech-shop requires a clean pinned storefront checkout');
  const { startStorefront } = await import('./storefront.mts');
  await startStorefront(process.argv[storefrontIndex + 1], record);
  const { Shop } = await import('../../services/shops/src/shop.ts');
  const { shopConfig } = await import('../../services/shops/src/catalog.ts');
  const { buildShopApp } = await import('../../services/shops/src/server.ts');
  for (const id of ['shop_b', 'shop_c'] as const)
    await buildShopApp(new Shop(() => shopConfig(id), loadKeys(id).privateKey)).listen({ host: '127.0.0.1', port: PORTS[id] });
} else await import('../../services/shops/src/index.ts');
await import('../../services/agent/src/index.ts');
const { createServer: vite } = await import('vite');
const config = (await import('../../apps/web/vite.config.ts')).default;
const web = await vite({ ...config, root: repo + 'apps/web', configFile: false,
  server: { ...config.server, host: 'localhost' },
  define: { 'import.meta.env.VITE_QEDI_API': JSON.stringify('live') } });
await web.listen();
const metadata = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  bank_startup: 'normal services/bank/src/index.ts',
  mode: 'mock', agent_mode: process.env.AGENT_MODE, demo_confirmation: process.env.QEDI_DEMO_CONFIRMATION === '1', anthropic_key_available: Boolean(process.env.ANTHROPIC_API_KEY),
  shop_a: storefrontIndex >= 0 ? { source: 'toka/qedi-tech-shop', commit: (await import('./storefront.mts')).STOREFRONT_SHA, pickup_disabled: true } : { source: 'services/shops/src/catalog.ts' }, urls: URLS };
writeFileSync(output + 'runtime.json', JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
