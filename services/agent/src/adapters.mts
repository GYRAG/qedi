import type { Bank, Model, ObjectValue } from './agent.mts';

// Accept an Anthropic SDK client; injection lets offline tests inspect exact API arguments.
export function claudeModel(client: any): Model {
  return { respond: (messages, tools, system) => client.beta.messages.create({
    model: 'claude-opus-5-5', max_tokens: 16000, output_config: { effort: 'medium' },
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    tool_choice: { type: 'auto' }, messages, tools, system
  }, { maxRetries: 0, timeout: 60_000 }) };
}

export function mcpBank(client: any): Bank {
  const allowed = new Set(['get_my_limits', 'search_products', 'create_cart', 'request_payment', 'get_payment_status']);
  return { async call(name: string, args: ObjectValue) {
    if (!allowed.has(name)) throw new Error('TOOL_NOT_ALLOWED');
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 15_000 });
    if (reply.isError) throw new Error('BANK_TOOL_ERROR');
    if (reply.structuredContent) return reply.structuredContent;
    if (!Array.isArray(reply.content) || reply.content.length !== 1 || reply.content[0].type !== 'text') throw new Error('INVALID_MCP_RESULT');
    return JSON.parse(reply.content[0].text);
  } };
}

// Only connect to a caller-confirmed local simulator. No production/sandbox switch yet.
// URL must come from the shared service constant once the shared package exists.
export async function connectSimulator(url: URL, secret: string, mode: string) {
  if (mode !== 'mock' || url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || url.pathname !== '/mcp') throw new Error('SIMULATOR_ONLY');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'qedi-shopping-agent', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${secret}` }, redirect: 'error' }
    }));
    const discovered = await client.listTools();
    for (const name of ['get_my_limits', 'search_products', 'create_cart', 'request_payment', 'get_payment_status']) {
      if (!discovered.tools.some(t => t.name === name)) throw new Error('BANK_TOOL_MISSING');
    }
    return { bank: mcpBank(client), close: () => client.close() };
  } catch { await client.close(); throw new Error('BANK_CONNECTION_FAILED'); }
}

export async function createClaudeModel() {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  return claudeModel(new Anthropic({ maxRetries: 0, timeout: 60_000 }));
}
