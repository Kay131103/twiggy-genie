import { requireUser, UnauthorizedError } from "@/lib/auth";
import { listOrders, previewOrder, placeOrder, trackOrder, cancelOrder } from "@/lib/commerce";
import { GuardrailError } from "@/lib/guardrails";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/orders — list recent orders with live status */
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    return NextResponse.json({ orders: await listOrders(user) });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

/**
 * POST /api/orders
 *  { action: "preview" } → confirmation id + summary
 *  { action: "place", confirmation_id, confirm_above_2000?: true } → place
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    if (body.action === "preview") {
      try {
        return NextResponse.json(await previewOrder(user));
      } catch (e) {
        return guardrail(e);
      }
    }
    if (body.action === "place") {
      try {
        const order = await placeOrder(user, body.confirmation_id, {
          confirm_high_total: body.confirm_high_total === true,
        });
        return NextResponse.json(order);
      } catch (e) {
        return guardrail(e);
      }
    }
    if (body.action === "track") {
      try {
        return NextResponse.json(await trackOrder(user, body.order_id));
      } catch (e) {
        return guardrail(e);
      }
    }
    if (body.action === "cancel") {
      try {
        return NextResponse.json(await cancelOrder(user, body.order_id));
      } catch (e) {
        return guardrail(e);
      }
    }
    return NextResponse.json({ error: "action must be preview|place|track|cancel" }, { status: 400 });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}

function guardrail(e: unknown) {
  if (e instanceof GuardrailError) {
    return NextResponse.json({ error: e.message, code: e.code }, { status: 400 });
  }
  throw e;
}
