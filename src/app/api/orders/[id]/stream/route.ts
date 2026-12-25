import { requireUser, UnauthorizedError } from "@/lib/auth";
import { getOrder } from "@/lib/commerce";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/orders/[id]/stream — SSE live order tracking.
 * Pushes the current simulated status every 2s until DELIVERED/CANCELLED.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const encoder = new TextEncoder();
    let closed = false;

    const stream = new ReadableStream({
      async start(controller) {
        const send = (data: unknown) => {
          if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };
        for (let i = 0; i < 300 && !closed; i++) {
          const order = await getOrder(user, id);
          if (!order) {
            send({ error: "not found" });
            break;
          }
          send({
            id: order.id,
            status: order.status,
            eta_min: order.eta_min,
            restaurant: order.restaurant_name,
            total: order.total,
            timeline: order.timeline,
          });
          if (order.status === "DELIVERED" || order.status === "CANCELLED") break;
          await new Promise((r) => setTimeout(r, 2000));
        }
        if (!closed) controller.close();
      },
      cancel() {
        closed = true;
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }
}
