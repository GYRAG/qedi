import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { claudeModel, connectSimulator } from '../src/adapters.mts';
import { ShoppingAgent } from '../src/agent.mts';
import { fixture, fixtureModel } from '../src/fixture.mts';

test('installed Claude SDK serializes the actual request without a live API call', async () => {
  let body: any;
  const client = new Anthropic({ apiKey: 'fixture-only', maxRetries: 0,
    // MOCK: intercepted Anthropic HTTP response. Real: Anthropic Messages endpoint.
    fetch: async (_url, options) => {
      body = JSON.parse(String(options?.body));
      return new Response(JSON.stringify({ id: 'fixture', type: 'message', role: 'assistant',
        model: 'claude-opus-5-5', content: [], stop_reason: 'end_turn', stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 } }), { headers: { 'content-type': 'application/json' } });
    }
  });
  const r = await claudeModel(client).respond([{ role: 'user', content: 'რძე' }], [], 'system');
  assert.equal(r.stop_reason, 'end_turn');
  assert.equal(body.fallbacks, 'default');
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.output_config.effort, 'medium');
});

test('real local MCP HTTP transport carries documented bank calls and Bearer auth', async t => {
  const f = fixture();
  const names = ['get_my_limits', 'search_products', 'create_cart', 'request_payment', 'get_payment_status'];
  // MOCK: bank handlers and authority. Real: bank owner's MCP server.
  const server = new Server({ name: 'fixture-bank', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: names.map(name => ({ name, inputSchema: { type: 'object' as const } })) }));
  server.setRequestHandler(CallToolRequestSchema, async r => ({ content: [{ type: 'text', text: JSON.stringify(await f.bank.call(r.params.name, r.params.arguments ?? {})) }] }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => 'fixture-session' });
  await server.connect(transport);
  let authenticated = 0;
  const http = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-key') { res.writeHead(401).end(); return; }
    authenticated++;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      await transport.handleRequest(req, res, text ? JSON.parse(text) : undefined);
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await server.close(); http.closeAllConnections(); await new Promise<void>(resolve => http.close(() => resolve())); });
  const address = http.address();
  assert.ok(address && typeof address === 'object');
  const connected = await connectSimulator(new URL(`http://127.0.0.1:${address.port}/mcp`), 'fixture-key', 'mock');
  try {
    const r = await new ShoppingAgent(connected.bank, fixtureModel(), f.host).run('ორი ლიტრი რძე');
    assert.equal(r.state, 'held');
    assert.equal(f.providerCalls(), 1);
    assert.ok(authenticated >= 7);
  } finally { await connected.close(); }
});
