import { db, initDb } from "@/db";
import { createSession } from "@/lib/auth";
import { cityCentroid } from "@/lib/geo";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DIETS = ["veg", "jain", "eggetarian", "nonveg"];

/**
 * POST /api/eval/token
 * Body: { "diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500 }
 * Creates a fresh throwaway user with that profile and returns
 * { "token": "..." } — usable as the MCP bearer token and for all REST APIs.
 */
export async function POST(req: Request) {
  await initDb();
  const body = await req.json().catch(() => ({}));
  const diet = DIETS.includes(body.diet) ? body.diet : "veg";
  const allergens = Array.isArray(body.allergens) ? body.allergens.map(String) : [];
  const city = typeof body.city === "string" && body.city ? body.city : "Bengaluru";
  const budget = Math.max(0, Number(body.budget) || 500);

  const id = "u_" + randomUUID().replace(/-/g, "").slice(0, 14);
  const email = `eval_${id}@twiggy.dev`;
  const loc = cityCentroid(city);
  await db().execute({
    sql: `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, budget, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      id,
      email,
      "eval-no-login",
      "Eval User",
      `Eval address, ${city}`,
      city,
      loc.lat,
      loc.lng,
      diet,
      JSON.stringify(allergens),
      budget,
      Date.now(),
    ],
  });
  const token = await createSession(id);
  return NextResponse.json({ token });
}
