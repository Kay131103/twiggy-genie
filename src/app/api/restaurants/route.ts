import { requireUser, UnauthorizedError } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/restaurants?query&city&cuisine&veg_only&min_rating&max_dish_price&open_now&max_eta */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const sp = new URL(req.url).searchParams;
    const num = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
    const results = await searchRestaurants(user, {
      query: sp.get("query") || undefined,
      city: sp.get("city") || undefined,
      cuisine: sp.get("cuisine") || undefined,
      veg_only: sp.get("veg_only") === "true",
      min_rating: num("min_rating"),
      max_dish_price: num("max_dish_price"),
      open_now: sp.get("open_now") === "true",
      max_eta: num("max_eta"),
      limit: num("limit"),
    });
    return NextResponse.json({ results });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}
