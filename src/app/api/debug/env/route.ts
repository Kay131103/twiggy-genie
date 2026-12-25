import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Debug: reports whether env vars are present (values are never returned). */
export async function GET() {
  const k = process.env.GEMINI_API_KEY;
  const g = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  return NextResponse.json({
    gemini_key_set: !!k,
    gemini_key_len: k?.length ?? 0,
    google_key_set: !!g,
    gemini_model: process.env.GEMINI_MODEL ?? null,
    node_env: process.env.NODE_ENV,
  });
}
