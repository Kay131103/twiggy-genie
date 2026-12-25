import { db, initDb } from "@/db";
import { createSession, hashPassword, rowToUser } from "@/lib/auth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/auth/signup { email, password, name?, city?, address?, diet?, allergens?, budget? } */
export async function POST(req: Request) {
  await initDb();
  const body = await req.json().catch(() => ({}));
  const { email, password, ...profile } = body;
  if (!email || !password) {
    return NextResponse.json({ error: "email and password are required" }, { status: 400 });
  }
  if (typeof password !== "string" || password.length < 6) {
    return NextResponse.json({ error: "password must be at least 6 characters" }, { status: 400 });
  }
  const existing = await db().execute({ sql: "SELECT id FROM users WHERE email = ?", args: [email] });
  if (existing.rows.length) {
    return NextResponse.json({ error: "Email already registered" }, { status: 409 });
  }
  const id = "u_" + crypto.randomUUID().slice(0, 12);
  await db().execute({
    sql: `INSERT INTO users (id, email, password_hash, name, address, city, diet, allergens, budget, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
    args: [
      id,
      String(email).toLowerCase(),
      hashPassword(password),
      profile.name ?? "",
      profile.address ?? "",
      profile.city ?? "",
      profile.diet ?? "veg",
      JSON.stringify(profile.allergens ?? []),
      Number(profile.budget ?? 500),
      Date.now(),
    ],
  });
  const token = await createSession(id);
  const row = await db().execute({ sql: "SELECT * FROM users WHERE id = ?", args: [id] });
  return NextResponse.json({ token, user: rowToUser(row.rows[0]) });
}
