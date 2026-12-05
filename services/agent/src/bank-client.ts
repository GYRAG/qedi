import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BANK_URL } from "./shared-shim.js";

export interface ToolInfo { name: string; description?: string; inputSchema: Record<string, unknown> }
export type ToolResult = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

/** What the agent needs from the bank. An interface, so tests can pass a fake. */
export interface BankTools {
  listTools(): Promise<ToolInfo[]>;
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  close(): Promise<void>;
}

/** MCP client to the bank layer at :4000/mcp. The agent key secret goes in the Authorization header. */
export async function connectBank(secret: string, url = `${BANK_URL}/mcp`): Promise<BankTools> {
  const client = new Client({ name: "qedi-demo-agent", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${secret}` } },
  });
  await client.connect(transport);

  return {
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema as Record<string, unknown> }));
    },
    async call(name, args) {
      const res = await client.callTool({ name, arguments: args });
      const content = res.content as { type: string; text?: string }[] | undefined;
      const text = content?.find((c) => c.type === "text")?.text ?? "null";
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { parsed = text; }
      if (res.isError) {
        const err = (parsed as { error?: { code: string; message: string } })?.error;
        return { ok: false, error: err ?? { code: "TOOL_ERROR", message: String(text) } };
      }
      return { ok: true, data: parsed };
    },
    close: () => client.close(),
  };
}
