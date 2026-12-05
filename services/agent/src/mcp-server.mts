// Re-exports only. The integration's fixture bank front (integration/live/bank-mcp.mts) lives
// outside this package, so it reaches the MCP SDK installed here through this file.
export { Server } from '@modelcontextprotocol/sdk/server/index.js';
export { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
export { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
