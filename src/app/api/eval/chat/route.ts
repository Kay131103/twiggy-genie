import { generateText, convertToModelMessages, stepCountIs, type ModelMessage } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { bearerFrom, userFromToken } from "@/lib/auth";
import { getMcpTools, type TracedToolCall } from "@/lib/mcpClient";
import { buildSystemPrompt } from "@/lib/genie";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

function geminiModel() {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  return google.chat((process.env.GEMINI_MODEL || "gemini-2.5-flash") as any);
}

interface EvalChatBody {
  messages: ModelMessage[];
}

/**
 * POST /api/eval/chat — same Genie agent, non-streaming, with a full tool trace
 * and token usage. Used by scripts/evals.ts (M6). Auth: Bearer token.
 */
export async function POST(req: Request) {
  const token = bearerFrom(req);
  const user = await userFromToken(token);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
  }
  const body = (await req.json().catch(() => ({}))) as EvalChatBody;
  if (!Array.isArray(body.messages)) {
    return NextResponse.json({ error: "messages array required" }, { status: 400 });
  }

  const trace: TracedToolCall[] = [];
  const tools = await getMcpTools(token!, trace);
  const system = await buildSystemPrompt(user);

  const started = Date.now();
  try {
    const result = await generateText({
      model: geminiModel(),
      maxRetries: 2,
      system,
      messages: body.messages,
      tools,
      stopWhen: stepCountIs(12),
    });

    const toolCalls = result.steps.flatMap((s) =>
      s.toolCalls.map((tc) => ({ tool: tc.toolName, args: (tc as any).input })),
    );
    return NextResponse.json({
      reply: result.text,
      tool_calls: toolCalls,
      tool_trace: trace,
      usage: result.usage,
      latency_ms: Date.now() - started,
    });
  } catch (e) {
    return NextResponse.json(
      {
        reply: `Agent error: ${e instanceof Error ? e.message : String(e)}`,
        tool_calls: [],
        tool_trace: trace,
        usage: undefined,
        latency_ms: Date.now() - started,
        error: true,
      },
      { status: 200 },
    );
  }
}
