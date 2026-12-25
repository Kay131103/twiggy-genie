import { handleMcpPost } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Twiggy MCP endpoint — Streamable HTTP at /mcp, per-user bearer auth.
 * Works with MCP Inspector, Claude Desktop (mcp-remote), Cursor, etc.
 */
export async function POST(req: Request) {
  return handleMcpPost(req);
}

export async function GET() {
  return new Response(
    JSON.stringify({ error: "GET not supported; use POST (Streamable HTTP)" }),
    { status: 405, headers: { "content-type": "application/json" } },
  );
}

export async function DELETE() {
  return new Response(null, { status: 204 });
}
