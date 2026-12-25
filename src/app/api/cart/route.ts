import { requireUser, UnauthorizedError } from "@/lib/auth";
import { addToCart, clearCart, updateCartQty, viewCart } from "@/lib/commerce";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/cart */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    return NextResponse.json(await viewCart(user));
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

/** POST /api/cart { dish_id, qty } — same guardrails as the MCP add_to_cart tool */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const { dish_id, qty } = await req.json().catch(() => ({}));
    const r = await addToCart(user, dish_id, qty ?? 1);
    if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: 400 });
    return NextResponse.json(r.cart);
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

/** PATCH /api/cart { dish_id, qty } */
export async function PATCH(req: Request) {
  try {
    const user = await requireUser(req);
    const { dish_id, qty } = await req.json().catch(() => ({}));
    return NextResponse.json(await updateCartQty(user, dish_id, Number(qty)));
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

/** DELETE /api/cart — clear */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser(req);
    await clearCart(user);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}
