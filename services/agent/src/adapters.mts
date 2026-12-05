import type { Bank, Model, ObjectValue } from './agent.mts';

export interface ClaudeOptions {
  model?: string;               // default: the team model (AGENTS.md section 7)
  max_tokens?: number;          // per model call
  refusal_fallback?: boolean;   // server-side fallback beta; default on
  max_retries?: number;
  timeout_ms?: number;
  fetch?: typeof fetch;         // offline tests intercept the HTTP request here
}

// Accept an Anthropic SDK client; injection lets offline tests inspect exact API arguments.
export function claudeModel(client: any, options: ClaudeOptions = {}): Model {
  const fallback = options.refusal_fallback === false ? {}
    : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
  return { respond: (messages, tools, system) => client.beta.messages.create({
    model: options.model ?? 'claude-opus-5-5', max_tokens: options.max_tokens ?? 16000,
    output_config: { effort: 'medium' }, ...fallback,
    tool_choice: { type: 'auto' }, messages, tools, system
  }, { maxRetries: options.max_retries ?? 0, timeout: options.timeout_ms ?? 60_000 }) };
}

// Live mode. The key comes from the caller (read from the environment, never logged or stored)
// and goes only to the official API host: an inherited ANTHROPIC_BASE_URL is ignored on purpose.
export async function createLiveClaude(apiKey: string, options: ClaudeOptions = {}) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // authToken: null, so an ANTHROPIC_AUTH_TOKEN left in the environment never travels with the key.
  const client = new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com', maxRetries: 2, timeout: 120_000,
    ...(options.fetch ? { fetch: options.fetch } : {}) });
  const requested = options.model ?? 'claude-opus-5-5';
  return {
    requested,
    model: claudeModel(client, { max_retries: 2, timeout_ms: 120_000, ...options, model: requested }),
    // Confirms the key works and the model exists for this account before any shopping starts.
    async preflight() {
      const info = await client.models.retrieve(requested);
      return { id: String(info.id), display_name: String(info.display_name) };
    },
    // Typed SDK errors -> a short message for a person. Never includes the key or request headers.
    describeError(error: unknown): { code: string; message: string } {
      const detail = error instanceof Anthropic.APIError ? safeMessage(error.message) : '';
      if (error instanceof Anthropic.AuthenticationError) return { code: 'ANTHROPIC_AUTH', message: `Anthropic API rejected the key (401). ANTHROPIC_API_KEY must be an API key from the Anthropic Console (sk-ant-api...). ${detail}`.trim() };
      if (error instanceof Anthropic.PermissionDeniedError) return { code: 'ANTHROPIC_PERMISSION', message: `This key may not use the requested model or feature (403). ${detail}` };
      if (error instanceof Anthropic.NotFoundError) return { code: 'ANTHROPIC_MODEL_NOT_FOUND', message: `Model "${requested}" was not found or is not available to this account (404). Pass another id with --model.` };
      if (error instanceof Anthropic.RateLimitError) return { code: 'ANTHROPIC_RATE_LIMIT', message: 'Anthropic API rate or spend limit reached (429). Try again later.' };
      if (error instanceof Anthropic.BadRequestError) return { code: 'ANTHROPIC_BAD_REQUEST', message: `Anthropic API rejected the request (400). ${detail}` };
      if (error instanceof Anthropic.APIConnectionTimeoutError) return { code: 'ANTHROPIC_TIMEOUT', message: 'Anthropic API did not answer in time.' };
      if (error instanceof Anthropic.APIConnectionError) return { code: 'ANTHROPIC_NETWORK', message: 'Could not reach api.anthropic.com. Check the network connection.' };
      if (error instanceof Anthropic.APIError) return { code: 'ANTHROPIC_API', message: `Anthropic API error ${error.status ?? ''}. ${detail}`.trim() };
      return { code: 'MODEL_CALL_FAILED', message: 'The model call failed before an answer arrived.' };
    }
  };
}
const safeMessage = (text: unknown) => typeof text === 'string'
  ? text.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300) : '';

export function mcpBank(client: any): Bank {
  const allowed = new Set(['get_my_limits', 'search_products', 'create_cart', 'request_payment', 'get_payment_status']);
  return { async call(name: string, args: ObjectValue) {
    if (!allowed.has(name)) throw new Error('TOOL_NOT_ALLOWED');
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 15_000 });
    if (reply.isError) {
      // AGENTS.md: a tool error is { error: { code, message } } as text. Only a well-formed code is kept.
      const error: Error & { code?: string } = new Error('BANK_TOOL_ERROR');
      try {
        const code = JSON.parse(reply.content[0].text).error.code;
        if (typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code)) error.code = code;
      } catch { /* no code to pass on */ }
      throw error;
    }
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
