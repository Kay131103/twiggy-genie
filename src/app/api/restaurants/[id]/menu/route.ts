import { requireUser, UnauthorizedError } from "@/lib/auth";
import { getMenu } from "@/lib/commerce";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/restaurants/[id]/menu?veg_only&max_price&max_spice&search */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const sp = new URL(req.url).searchParams;
    const num = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
    const menu = await getMenu(user, id, {
      veg_only: sp.get("veg_only") === "true",
      max_price: num("max_price"),
      max_spice: num("max_spice"),
      search: sp.get("search") || undefined,
    });
    return NextResponse.json(menu);
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const anyE = e as any;
    if (anyE?.code === "NOT_FOUND") return NextResponse.json({ error: anyE.message }, { status: 404 });
    throw e;
  }
}
