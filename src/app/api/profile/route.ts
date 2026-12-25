import { db, initDb } from "@/db";
import { requireUser, rowToUser, UnauthorizedError } from "@/lib/auth";
import { cityCentroid } from "@/lib/geo";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/profile */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    return NextResponse.json({ user });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

/** PUT /api/profile — update address, city, diet, allergens, budget */
export async function PUT(req: Request) {
  try {
    const user = await requireUser(req);
    await initDb();
    const body = await req.json().catch(() => ({}));
    const city = body.city !== undefined ? String(body.city) : user.city;
    const loc = cityCentroid(city);
    const lat = body.lat !== undefined ? Number(body.lat) : user.lat ?? loc.lat;
    const lng = body.lng !== undefined ? Number(body.lng) : user.lng ?? loc.lng;
    const allergens = body.allergens !== undefined ? JSON.stringify(body.allergens) : JSON.stringify(user.allergens);
    const budget = body.budget !== undefined ? Math.max(0, Number(body.budget) || 500) : user.budget;
    await db().execute({
      sql: `UPDATE users SET name=?, address=?, city=?, lat=?, lng=?, diet=?, allergens=?, budget=? WHERE id=?`,
      args: [
        body.name ?? user.name,
        body.address ?? user.address,
        city,
        lat,
        lng,
        body.diet ?? user.diet,
        allergens,
        budget,
        user.id,
      ],
    });
    const res = await db().execute({ sql: "SELECT * FROM users WHERE id = ?", args: [user.id] });
    return NextResponse.json({ user: rowToUser(res.rows[0]) });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}
