import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { loadKeys, sign, verify, hashOf, URLS } from '@qedi/shared/node';
import { isolatePorts } from './ports.mts';
import { startStorefront } from './storefront.mts';
import { buildApp } from '../../services/bank/src/app.ts';
import { openDb } from '../../services/bank/src/db.ts';
import { mcpShopClient } from '../../services/bank/src/shops.ts';
import { TbcRail } from '../../services/bank/src/rails/rail.ts';
import { TbcClient } from '../../services/bank/src/rails/tbc-client.ts';
import { startMockTbc, MOCK_CREDENTIALS, MOCK_SAVED_CARD } from '../../services/bank/src/rails/tbc-simulator.ts';
import { connectBank } from '../../services/agent/src/bank-client.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('uploaded storefront and MCP share catalog; bank verifies quote, holds once and captures signed delivery once', async t => {
  assert.ok(process.env.QEDI_TEST_STOREFRONT, 'Set QEDI_TEST_STOREFRONT to the pinned clean checkout');
  await isolatePorts(); process.env.TBC_MODE = 'mock';
  const records: any[] = [];
  const shop = await startStorefront(process.env.QEDI_TEST_STOREFRONT, r => records.push(r));
  if (!shop.listening) await once(shop, 'listening');
  t.after(() => new Promise<void>(resolve => shop.close(() => resolve())));
  const merchant = new Client({ name: 'storefront-review', version: '1' });
  await merchant.connect(new StreamableHTTPClientTransport(new URL(URLS.shop_a + '/mcp')));
  t.after(() => merchant.close());
  const call = async (name: string, args: any) => {
    const result: any = await merchant.callTool({ name, arguments: args }); assert.ok(!result.isError);
    return JSON.parse(result.content.find((x: any) => x.type === 'text').text);
  };
  const storefront: any = await (await fetch(URLS.shop_a + '/api/products')).json();
  const catalog = (await call('search_products', { query: '', limit: 100 })).results;
  const fields = (p: any) => [p.product_id, p.name, p.price_tetri, p.in_stock, p.category];
  assert.deepEqual(storefront.results.map(fields), catalog.map(fields));
  const info: any = await (await fetch(URLS.shop_a + '/api/info')).json();
  assert.deepEqual(info.slots, (await call('get_delivery_options', {})).slots);
  const product = catalog.find((p: any) => p.name === 'Xiaomi Type-C Earphones White');
  assert.equal(product.price_tetri, 3900); assert.equal(product.in_stock, true);
  // A panel stock/price edit is immediately visible through both public faces.
  const admin = (suffix: string, body: unknown) => fetch(URLS.shop_a + '/admin/products/' + product.product_id + suffix,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await admin('/stock', { in_stock: false }); await admin('/price', { price_tetri: 4000 });
  const changed: any = await (await fetch(URLS.shop_a + '/api/products/' + product.product_id)).json();
  assert.deepEqual(fields(changed), fields(await call('get_product', { product_id: product.product_id })));
  assert.equal(changed.in_stock, false); assert.equal(changed.price_tetri, 4000);
  await admin('/stock', { in_stock: true }); await admin('/price', { price_tetri: 3900 });
  const provider = await startMockTbc(); t.after(() => provider.close());
  const db = openDb(':memory:'); t.after(() => db.close());
  const running = buildApp({ db, rail: new TbcRail(new TbcClient({ mode: 'mock', baseUrl: provider.url, ...MOCK_CREDENTIALS })),
    shops: mcpShopClient, bankPrivateKey: loadKeys('bank').privateKey, shopPublicKey: id => loadKeys(id).publicKey,
    savedCard: { rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } });
  URLS.bank = await running.app.listen({ host: '127.0.0.1', port: 0 }); t.after(() => running.app.close());
  const grant = running.bank.createRule({ rule: { customer_id: 'cus_demo', categories: ['electronics'], shops: ['shop_a'],
    total_budget_tetri: 50000, per_order_max_tetri: 10000, over_limit: 'decline',
    funding: { kind: 'tbc_saved_card', rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } },
    agent_id: 'agent_demo', agent_public_key: loadKeys('agent_demo').publicKeyB64u });
  const client = await connectBank(grant.secret, URLS.bank + '/mcp'); t.after(() => client.close());
  const result = await client.call('create_cart', { shop_id: 'shop_a', items: [{ product_id: product.product_id, qty: 1 }] });
  assert.ok(result.ok); const cart: any = result.data;
  assert.ok(verify(cart, 'qedi/cart/v1', loadKeys('shop_a').publicKey));
  assert.deepEqual([cart.payload.items[0].unit_price_tetri, cart.payload.items[0].qty, cart.payload.fees_tetri, cart.payload.total_tetri], [3900, 1, 1000, 4900]);
  const request = sign('qedi/payment-request/v1', { cart, agent_id: 'agent_demo', ts: new Date().toISOString(), idempotency_key: 'storefront-one' }, 'agent_demo', loadKeys('agent_demo').privateKey);
  const paid = await client.call('request_payment', request as any); assert.ok(paid.ok);
  const decision: any = paid.data; assert.equal(decision.status, 'approved');
  assert.deepEqual(await client.call('request_payment', request as any), paid);
  assert.deepEqual([provider.sim.stats.execution, provider.sim.stats.completion], [1, 0]);
  assert.equal(running.bank.listPayments()[0].state, 'held');
  // The bank sends place_order asynchronously after persisting held.
  let ordered = false;
  for (let i = 0; i < 40; i++) {
    const orders: any = await (await fetch(URLS.shop_a + '/admin/orders')).json();
    ordered = orders.orders.some((o: any) => o.payment_id === decision.payment_id);
    if (ordered) break;
    await delay(50);
  }
  assert.ok(ordered, 'Bank must place the held order at the real merchant before delivery');
  for (let i = 0; i < 2; i++) {
    const delivered = await fetch(URLS.shop_a + '/admin/orders/' + decision.payment_id + '/deliver', { method: 'POST' });
    assert.equal(delivered.status, 200, await delivered.text());
  }
  const payment = running.bank.listPayments()[0]; assert.equal(payment.state, 'captured');
  const receipt = payment.receipts.at(-1)!;
  assert.ok(verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey));
  assert.deepEqual([receipt.payload.payment_id, receipt.payload.cart_hash, receipt.payload.amount_tetri, receipt.payload.state],
    [payment.id, hashOf(payment.cart), 4900, 'captured']);
  assert.deepEqual([provider.sim.stats.execution, provider.sim.stats.completion], [1, 1]);
  assert.ok(records.some(r => r.kind === 'storefront_delivery_forwarded' && r.status === 200));
  console.log(JSON.stringify({ products_compared: catalog.length, price_and_stock_updates_match: true,
    product: product.product_id, goods: 3900, delivery: 1000, total: 4900, hold: 1, capture: 1, retry_no_duplicate: true, signature_and_binding: true }));
});
