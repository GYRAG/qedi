// Integration test harness only: Toka owns the unmodified standalone storefront.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadKeys, verify, PORTS, URLS } from '@qedi/shared/node';

export const STOREFRONT_SHA = '1ced96b72ddd2ca8abee2db2fa73d23e5a452442';

export async function startStorefront(directory: string, record: (value: unknown) => void) {
  const root = resolve(directory);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), STOREFRONT_SHA, 'Use the reviewed storefront commit');
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'Storefront checkout must be clean');
  const require = createRequire(root + '/package.json');
  const { serve } = require('@hono/node-server');
  const { serveStatic } = require('@hono/node-server/serve-static');
  // MOCK: local merchant trust registration using generated development keys only.
  // The bank still verifies the real shop signature through its normal startup path.
  const previous = process.env.SHOP_PRIVATE_KEY_PEM;
  process.env.SHOP_PRIVATE_KEY_PEM = String(loadKeys('shop_a').privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const { app } = await import(pathToFileURL(root + '/src/app.ts').href);
  app.use('/*', serveStatic({ root: root.replaceAll('\\', '/') + '/public' }));
  const key = await (await app.request('/admin/public-key')).json();
  assert.equal(key.public_key, loadKeys('shop_a').publicKeyB64u);
  if (previous === undefined) delete process.env.SHOP_PRIVATE_KEY_PEM;
  else process.env.SHOP_PRIVATE_KEY_PEM = previous;
  // Explicit rehearsal setup: pickup is NOT home delivery. The current bank contract
  // has no delivery-slot parameter. Disable pickup using Toka's existing demo control.
  const configured = await app.request('/admin/delivery/free-slot', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ available: false }),
  });
  assert.equal(configured.status, 200);
  const server = serve({ hostname: '127.0.0.1', port: PORTS.shop_a, fetch: async (request: Request) => {
    const response = await app.fetch(request);
    if (request.method === 'POST' && /^\/admin\/orders\/[^/]+\/deliver$/.test(new URL(request.url).pathname) && response.ok) {
      const signed = await response.clone().json();
      assert.ok(verify(signed, 'qedi/delivery/v1', loadKeys('shop_a').publicKey));
      // Toka returns signed delivery evidence; the grocery server posts it itself.
      // Bridge that transport difference, without changing either owner's code.
      const bank = await fetch(URLS.bank + '/shop-events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(signed) });
      record({ kind: 'storefront_delivery_forwarded', payment_id: signed.payload.payment_id, status: bank.status });
      if (!bank.ok) return new Response('Bank rejected the signed delivery event', { status: 502 });
    }
    return response;
  } });
  record({ kind: 'storefront_startup', commit: STOREFRONT_SHA, merchant: 'shop_a', name: 'ქედი ტექ',
    url: URLS.shop_a, pickup_disabled: true, signing: 'generated local shop_a development key' });
  return server;
}
