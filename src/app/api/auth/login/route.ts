import { db, initDb } from "@/db";
import { createSession, rowToUser, verifyPassword } from "@/lib/auth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/auth/login { email, password } → { token, user } */
export async function POST(req: Request) {
  await initDb();
  const { email, password } = await req.json().catch(() => ({}));
  if (!email || !password) {
    return NextResponse.json({ error: "email and password are required" }, { status: 400 });
  }
  const res = await db().execute({ sql: "SELECT * FROM users WHERE email = ?", args: [String(email).toLowerCase()] });
  const row = res.rows[0] as any;
  if (!row || !verifyPassword(password, row.password_hash)) {
    return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  }
  const token = await createSession(row.id);
  return NextResponse.json({ token, user: rowToUser(row) });
}
