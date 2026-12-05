// Normal account-demo startup. --isolated only changes ports/storage, never the selected adapter.
import { existsSync, readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PORTS, URLS, loadKeys } from '@qedi/shared/node';
import { isolatePorts } from '../integration/smoke/ports.mts';
if (existsSync('.env')) for (const [key, value] of Object.entries(parseEnv(readFileSync('.env', 'utf8')))) if (process.env[key] === undefined) process.env[key] = value;
process.env.ACCOUNT_PAYMENT_MODE ??= 'simulator';
if (process.env.ACCOUNT_PAYMENT_MODE !== 'simulator') throw new Error('TBC AIS/PIS access is not configured; only the labeled simulator can start');
process.env.AGENT_MODE ??= 'fixture';
process.env.QEDI_ACCOUNT_CATALOG ??= '1';
process.env.VITE_QEDI_API = 'live';
if (process.argv.includes('--isolated')) {
  await isolatePorts(); process.env.QEDI_DATA_DIR = mkdtempSync(join(tmpdir(), 'qedi-account-demo-'));
}
process.env.QEDI_DATA_DIR ||= join(process.cwd(), 'data');
mkdirSync(process.env.QEDI_DATA_DIR, { recursive: true });
for (const id of ['bank', 'agent_demo', 'shop_a', 'shop_b', 'shop_c']) loadKeys(id);
const { accountSimulator } = await import('../services/bank/src/accounts/simulator.ts');
await accountSimulator(join(process.env.QEDI_DATA_DIR, 'account-simulator.db')).listen({ host: '127.0.0.1', port: PORTS.tbc_mock });
await import('../services/bank/src/index.ts');
await import('../services/shops/src/index.ts');
await import('../services/agent/src/index.ts');
const { createServer } = await import('vite');
const config = (await import('../apps/web/vite.config.ts')).default;
const web = await createServer({ ...config, root: join(process.cwd(), 'apps/web'), configFile: false,
  server: { ...config.server, host: '127.0.0.1' }, define: { 'import.meta.env.VITE_QEDI_API': JSON.stringify('live') } });
await web.listen();
console.log(JSON.stringify({ mode: 'account-simulator', real_money: false, agent: process.env.AGENT_MODE, urls: URLS, data: process.env.QEDI_DATA_DIR }, null, 2));
