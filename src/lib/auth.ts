import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { db, initDb } from "@/db";

/** Password hashing with scrypt (no external deps). */
export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pw, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(pw, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
  created_at: number;
}

export function rowToUser(row: any): UserRow {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? "",
    address: row.address ?? "",
    city: row.city ?? "",
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    diet: row.diet,
    allergens: JSON.parse(row.allergens || "[]"),
    budget: row.budget ?? 500,
    created_at: row.created_at,
  };
}

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

export async function createSession(userId: string): Promise<string> {
  await initDb();
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  await db().execute({
    sql: "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)",
    args: [token, userId, now, now + SESSION_TTL_MS],
  });
  return token;
}

export async function userFromToken(token: string | null | undefined): Promise<UserRow | null> {
  if (!token) return null;
  await initDb();
  const res = await db().execute({
    sql: `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token = ? AND s.expires_at > ?`,
    args: [token, Date.now()],
  });
  const row = res.rows[0];
  return row ? rowToUser(row) : null;
}

export function bearerFrom(req: Request): string | null {
  const auth = req.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m ? m[1].trim() : null;
}

export async function requireUser(req: Request): Promise<UserRow> {
  const user = await userFromToken(bearerFrom(req));
  if (!user) throw new UnauthorizedError();
  return user;
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
  }
}
