import { streamText, convertToModelMessages, stepCountIs, type UIMessage } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { bearerFrom, userFromToken } from "@/lib/auth";
import { getMcpTools, type TracedToolCall } from "@/lib/mcpClient";
import { buildSystemPrompt } from "@/lib/genie";

export const runtime = "nodejs";
export const maxDuration = 60;

function geminiModel() {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  return google.chat((process.env.GEMINI_MODEL || "gemini-2.5-flash") as any);
}

/**
 * POST /api/chat — Genie streaming chat (Vercel AI SDK UI message stream).
 * Auth: Bearer session token. The agent drives the same MCP tools as external assistants.
 */
export async function POST(req: Request) {
  const user = await userFromToken(bearerFrom(req));
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  const { messages } = (await req.json().catch(() => ({}))) as { messages?: UIMessage[] };
  if (!Array.isArray(messages)) {
    return new Response(JSON.stringify({ error: "messages required" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: "GEMINI_API_KEY not configured on the server" }),
      { status: 500, headers: { "content-type": "application/json" } },
    );
  }

  const trace: TracedToolCall[] = [];
  const tools = await getMcpTools(bearerFrom(req)!, trace);
  const system = await buildSystemPrompt(user);

  const result = streamText({
    model: geminiModel(),
    system,
    messages: convertToModelMessages(messages),
    tools,
    stopWhen: stepCountIs(12),
    onError: ({ error }) => {
      console.error("[genie] stream error:", error);
    },
  });

  // Expose the tool trace for debugging/evals via response header count
  const response = result.toUIMessageStreamResponse();
  return response;
}
