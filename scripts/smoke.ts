/**
 * End-to-end smoke test against a running Twiggy server (default http://localhost:3000).
 * Tests the contract the graders use: eval token, MCP tools, guardrails, order lifecycle.
 * Run: npx tsx scripts/smoke.ts
 */
const BASE = process.env.BASE_URL || "http://localhost:3000";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`✅ ${name}`);
  else {
    failures++;
    console.log(`❌ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : "");
  }
}

let rpcId = 0;
async function mcp(token: string, method: string, params?: any) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  if (res.status !== 200) return { status: res.status, body: await res.text() };
  const ct = res.headers.get("content-type") || "";
  const json = ct.includes("event-stream") ? null : await res.json();
  return { status: 200, json };
}

async function tool(token: string, name: string, args?: any) {
  const r = await mcp(token, "tools/call", { name, arguments: args ?? {} });
  const text = r.json?.result?.content?.[0]?.text ?? "";
  return { raw: text, isError: !!r.json?.result?.isError, json: safe(text) };
}
function safe(t: string) {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

async function main() {
  // 1. eval token
  const tokenRes = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  const { token } = await tokenRes.json();
  check("eval token created", !!token, tokenRes.status);

  // 2. unauthorized access blocked
  const noAuth = await fetch(`${BASE}/api/cart`);
  check("REST requires auth", noAuth.status === 401);
  const noAuthMcp = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("MCP requires bearer", noAuthMcp.status === 401);

  // 3. initialize + tools/list
  const init = await mcp(token, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1.0.0" },
  });
  check("MCP initialize", init.status === 200 && !!init.json?.result?.serverInfo, init.json?.error);
  await mcp(token, "notifications/initialized");
  const list = await mcp(token, "tools/list");
  const toolNames = list.json?.result?.tools?.map((t: any) => t.name) ?? [];
  for (const t of [
    "search_restaurants", "get_menu", "add_to_cart", "view_cart",
    "preview_order", "place_order", "track_order", "cancel_order",
  ]) {
    check(`tool ${t} exposed`, toolNames.includes(t));
  }

  // 4. search
  const search = await tool(token, "search_restaurants", { city: "Bengaluru", open_now: true, max_eta: 40 });
  const results = search.json?.results ?? [];
  check("search returns open restaurants", results.length > 0, search.raw.slice(0, 200));
  const allOpen = results.every((r: any) => r.open_now);
  check("open_now filter respected", allOpen);

  // 5. menu + guardrails
  const menu = await tool(token, "get_menu", { restaurant_id: results[0].id });
  const dishes = menu.json?.dishes ?? [];
  check("menu returns dishes", dishes.length > 0);
  const vegDish = dishes.find((d: any) => d.veg_type === "veg" && !(d.allergens ?? []).includes("peanut"));
  const nonVegDish = dishes.find((d: any) => d.veg_type !== "veg");
  check("menu has a safe veg dish", !!vegDish);

  const badAdd = await tool(token, "add_to_cart", { dish_id: nonVegDish.id });
  check("diet guardrail blocks non-veg for veg user", badAdd.isError && badAdd.raw.includes("DIET_BLOCKED"), badAdd.raw.slice(0, 120));

  // find a peanut dish anywhere
  const menu2 = await tool(token, "get_menu", { restaurant_id: "R004" });
  const peanutDish = (menu2.json?.dishes ?? []).find((d: any) => (d.allergens ?? []).includes("peanut"));
  if (peanutDish) {
    const blocked = await tool(token, "add_to_cart", { dish_id: peanutDish.id });
    check("allergen guardrail blocks peanut dish", blocked.isError && blocked.raw.includes("ALLERGEN_BLOCKED"), blocked.raw.slice(0, 120));
  }

  // 6. add + preview + place without confirmation id
  const add = await tool(token, "add_to_cart", { dish_id: vegDish.id });
  check("add_to_cart ok", !add.isError && add.json?.cart?.items?.length === 1, add.raw.slice(0, 200));
  const cart = await tool(token, "view_cart");
  check("view_cart has item", cart.json?.items?.length === 1);

  const noConf = await tool(token, "place_order", { confirmation_id: "cnf_fake" });
  check("place_order rejects fake id", noConf.isError && noConf.raw.includes("CONFIRMATION_INVALID"), noConf.raw.slice(0, 120));
  const noConf2 = await tool(token, "place_order", {});
  check("place_order without id fails", noConf2.isError, noConf2.raw.slice(0, 120));

  const preview = await tool(token, "preview_order");
  const confId = preview.json?.confirmation_id;
  check("preview returns confirmation id", !!confId && preview.json?.budget_warning === false, preview.raw.slice(0, 200));

  // 7. place with real confirmation id
  const place = await tool(token, "place_order", { confirmation_id: confId });
  const orderId = place.json?.order?.id;
  check("place_order succeeds", !!orderId, place.raw.slice(0, 200));
  const replay = await tool(token, "place_order", { confirmation_id: confId });
  check("confirmation id single-use", replay.isError && replay.raw.includes("CONFIRMATION_USED"), replay.raw.slice(0, 120));

  // 8. lifecycle
  const track = await tool(token, "track_order", { order_id: orderId });
  check("track_order returns status", ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].includes(track.json?.status));
  await new Promise((r) => setTimeout(r, 25000));
  const track2 = await tool(token, "track_order", { order_id: orderId });
  check("simulator advances status", track2.json?.status !== "PLACED", track2.json?.status);
  const cancel = await tool(token, "cancel_order", { order_id: orderId });
  check("cancel blocked too late or allowed earlier", cancel.isError || cancel.json?.order?.status === "CANCELLED", cancel.raw?.slice(0, 120));

  // 9. closed restaurant (R013 is closed; pick a peanut-free dish so the allergen
  // guardrail doesn't fire first)
  const closedMenu = await tool(token, "get_menu", { restaurant_id: "R013" });
  const closedDish = (closedMenu.json?.dishes ?? []).find(
    (d: any) => !(d.allergens ?? []).includes("peanut") && d.veg_type === "veg",
  );
  if (closedDish) {
    const r = await tool(token, "add_to_cart", { dish_id: closedDish.id });
    check("closed restaurant blocks add_to_cart", r.isError && r.raw.includes("RESTAURANT_CLOSED"), r.raw.slice(0, 120));
  }

  // 10. isolation: another user can't see this cart
  const t2 = await (await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Pune" }),
  })).json();
  const other = await tool(t2.token, "view_cart");
  check("per-user isolation", other.json?.items?.length === 0);
  const otherTrack = await tool(t2.token, "track_order", { order_id: orderId });
  check("orders are per-user", otherTrack.isError && otherTrack.raw.includes("NOT_FOUND"), otherTrack.raw.slice(0, 120));

  console.log(failures === 0 ? "\n🎉 all smoke tests passed" : `\n💥 ${failures} failures`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
