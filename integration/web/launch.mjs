import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
const live = process.argv.includes('--live');
// Node's dotenv parser preserves variables already inherited from PowerShell.
// No credential is passed on a command line or serialized to output.
try { if (existsSync(envFile)) loadEnvFile(envFile); }
catch { console.error('Could not load the project .env file. Check its format and permissions.'); process.exit(2); }
if (process.env.TBC_MODE && process.env.TBC_MODE !== 'mock') {
  console.error('This web demo only supports TBC_MODE=mock (local simulator, no real money).');
  process.exit(2);
}
if (live && !process.env.ANTHROPIC_API_KEY?.trim()) {
  console.error(`Live mode needs ANTHROPIC_API_KEY. Add it to ${envFile} or set it in this PowerShell session. Existing environment values take precedence. No API request was sent.`);
  process.exit(2);
}
if (!process.argv.includes('--check')) {
  const script = live ? 'dev:live' : 'dev';
  // These command strings are fixed, never derived from a task, key, or .env value.
  const child = process.platform === 'win32'
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm run ${script}`], { cwd: root, stdio: 'inherit', windowsHide: true })
    : spawn('npm', ['run', script], { cwd: root, stdio: 'inherit' });
  child.on('error', () => { console.error('Could not start npm. Check the Node/npm installation.'); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
