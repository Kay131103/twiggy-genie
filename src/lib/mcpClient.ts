import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { jsonSchema, type ToolSet } from "ai";

/**
 * Genie ⇄ MCP adapter.
 * The agent does NOT call commerce functions directly — it connects to Twiggy's
 * own MCP server at /mcp as an authenticated MCP client and drives the exact
 * same tools any external assistant would use.
 */

export interface TracedToolCall {
  tool: string;
  args: unknown;
  ok: boolean;
  brief: string;
}

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

interface CachedClient {
  client: Client;
  tools: ToolSet;
  token: string;
  created: number;
}

const globalCache = globalThis as unknown as {
  __twiggyMcpClients?: Map<string, CachedClient>;
};
const cache = (globalCache.__twiggyMcpClients ??= new Map());

/** Create (or reuse) an MCP client session for a user token and expose its tools as AI SDK tools. */
export async function getMcpTools(
  token: string,
  trace?: TracedToolCall[],
): Promise<ToolSet> {
  const cached = cache.get(token);
  if (cached && Date.now() - cached.created < 10 * 60 * 1000) {
    // still fresh; reuse (tools are stateless wrappers around a live client)
    return cached.tools;
  }
  if (cached) {
    try {
      await cached.client.close();
    } catch {
      /* ignore */
    }
    cache.delete(token);
  }

  const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", BASE_URL), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    reconnectionOptions: {
      maxRetries: 1,
      initialReconnectionDelay: 200,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1.5,
    },
  });
  await client.connect(transport);

  const { tools: mcpTools } = await client.listTools();

  const toolSet: ToolSet = {};
  for (const t of mcpTools) {
    toolSet[t.name] = {
      description: t.description ?? "",
      inputSchema: jsonSchema(t.inputSchema as any),
      execute: async (args: unknown) => {
        try {
          const res = await client.callTool({ name: t.name, arguments: (args as any) ?? {} });
          const brief = summarize(res);
          trace?.push({ tool: t.name, args, ok: !res.isError, brief });
          const text = (res.content as any[])
            ?.map((c) => (c.type === "text" ? c.text : JSON.stringify(c)))
            .join("\n");
          return text ?? JSON.stringify(res);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          trace?.push({ tool: t.name, args, ok: false, brief: msg });
          return `Error: ${msg}`;
        }
      },
    };
  }

  const entry: CachedClient = { client, tools: toolSet, token, created: Date.now() };
  cache.set(token, entry);
  // opportunistic cleanup
  if (cache.size > 50) {
    for (const [k, v] of cache) {
      if (Date.now() - v.created > 15 * 60 * 1000) {
        v.client.close().catch(() => {});
        cache.delete(k);
      }
    }
  }
  return toolSet;
}

function summarize(res: any): string {
  const text = (res?.content as any[])
    ?.map((c) => (c.type === "text" ? c.text : ""))
    .join(" ");
  if (!text) return "";
  try {
    const parsed = JSON.parse(text);
    if (parsed.results) return `${parsed.results.length} restaurants`;
    if (parsed.dishes) return `menu ${parsed.dishes.length} dishes (open_now=${parsed.restaurant?.open_now})`;
    if (parsed.items) return `cart ${parsed.items.length} items ₹${parsed.total}`;
    if (parsed.confirmation_id) return `preview total ₹${parsed.total} warning=${parsed.budget_warning}`;
    if (parsed.id && parsed.status) return `order ${parsed.id} ${parsed.status}`;
    return text.slice(0, 120);
  } catch {
    return text.replace(/\s+/g, " ").slice(0, 120);
  }
}
