import { beforeAll, describe, expect, it } from "vitest";

/**
 * Commerce flow tests against an in-memory database.
 * Run with: TURSO_DATABASE_URL=":memory:" npx vitest
 */
process.env.TURSO_DATABASE_URL = ":memory:";

import { initDb, db } from "../src/db";
import { hashPassword } from "../src/lib/auth";
import {
  addToCart,
  getMenu,
  orderViewFrom,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "../src/lib/commerce";
import { haversineKm, travelMinutes, etaMinutes } from "../src/lib/geo";
import type { UserRow } from "../src/lib/auth";

const ensured = new Set<string>();
async function ensureUser(u: UserRow) {
  if (ensured.has(u.id)) return u;
  await db().execute({
    sql: `INSERT OR IGNORE INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, budget, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [u.id, u.email, hashPassword("x"), u.name, u.address, u.city, u.lat, u.lng, u.diet, JSON.stringify(u.allergens), u.budget, Date.now()],
  });
  ensured.add(u.id);
  return u;
}

const user = (over: Partial<UserRow> = {}): UserRow =>
  ({
    id: "u_test",
    email: "t@t.dev",
    name: "T",
    address: "12 MG Road, Bengaluru",
    city: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    diet: "veg",
    allergens: ["peanut"],
    budget: 500,
    created_at: 0,
    ...over,
  }) as UserRow;

beforeAll(async () => {
  await initDb();
});

describe("search", () => {
  it("filters by city and rating", async () => {
    const r = await searchRestaurants(user(), { city: "Bengaluru", min_rating: 4 });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.city === "Bengaluru" && x.rating >= 4)).toBe(true);
  });
  it("veg_only excludes restaurants without veg dishes", async () => {
    const r = await searchRestaurants(user(), { veg_only: true, limit: 100 });
    expect(r.every((x) => x.veg_dishes > 0)).toBe(true);
  });
});

describe("menu & ETA", () => {
  it("marks blocked dishes with allowed_for_you=false", async () => {
    const m = await getMenu(user(), "R001");
    expect(m.dishes.length).toBe(25);
    const blocked = m.dishes.filter((d) => !d.allowed_for_you);
    expect(blocked.every((d) => d.blocked_reason != null)).toBe(true);
    const peanut = m.dishes.find((d) => d.allergens.includes("peanut"));
    if (peanut) expect(peanut.allowed_for_you).toBe(false);
  });
});

describe("cart guardrails", () => {
  it("blocks allergen dish", async () => {
    const m = await getMenu(user({ allergens: ["soy"] }), "R003"); // chinese, likely soy
    const soy = m.dishes.find((d) => d.allergens.includes("soy"));
    if (soy) {
      const r = await addToCart(user({ allergens: ["soy"] }), soy.id, 1);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("ALLERGEN_BLOCKED");
    }
  });
  it("blocks nonveg for veg user", async () => {
    const m = await getMenu(user({ diet: "veg" }), "R004");
    const nonveg = m.dishes.find((d) => d.veg_type === "nonveg");
    if (nonveg) {
      const r = await addToCart(user({ diet: "veg" }), nonveg.id, 1);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("DIET_BLOCKED");
    }
  });
  it("blocks jain user from non-jain dishes", async () => {
    const m = await getMenu(user({ diet: "jain", allergens: [] }), "R001");
    const nonJain = m.dishes.find((d) => !d.jain_friendly);
    if (nonJain) {
      const r = await addToCart(user({ diet: "jain", allergens: [] }), nonJain.id, 1);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("DIET_BLOCKED");
    }
  });
});

describe("confirmation flow", () => {
  it("place_order fails without confirmation id", async () => {
    await expect(placeOrder(user(), "cnf_fake")).rejects.toThrow(/Invalid confirmation id/);
    await expect(placeOrder(user(), "")).rejects.toThrow(/requires a valid confirmation id/);
  });
  it("preview → place → single-use works", async () => {
    const u = await ensureUser(user({ id: "u_flow", email: "flow@t.dev", allergens: [] }));
    const m = await getMenu(u, "R001");
    const veg = m.dishes.find((d) => d.veg_type === "veg");
    await addToCart(u, veg!.id, 2);
    const p = await previewOrder(u);
    expect(p.confirmation_id).toMatch(/^cnf_/);
    expect(p.items.length).toBe(1);
    const o = await placeOrder(u, p.confirmation_id);
    expect(o.id).toMatch(/^TW/);
    expect(o.status).toBe("PLACED");
    await expect(placeOrder(u, p.confirmation_id)).rejects.toThrow(/already used/);
    // cart cleared after placing
    const c = await viewCart(u);
    expect(c.items.length).toBe(0);
  });
});

describe("order lifecycle simulator", () => {
  it("advances through stages over time", () => {
    const now = Date.now();
    const row = (offsetSec: number) => ({ placed_at: now - offsetSec * 1000, cancelled_at: null, delivered_at: null, id: "TW1", items: "[]" });
    expect(orderViewFrom(row(0)).status).toBe("PLACED");
    expect(orderViewFrom(row(30)).status).toBe("ACCEPTED");
    expect(orderViewFrom(row(70)).status).toBe("PREPARING");
    expect(orderViewFrom(row(200)).status).toBe("OUT_FOR_DELIVERY");
    expect(orderViewFrom(row(500)).status).toBe("DELIVERED");
    const cancelled = orderViewFrom({ placed_at: now, cancelled_at: now + 1, delivered_at: null, id: "TW2", items: "[]" });
    expect(cancelled.status).toBe("CANCELLED");
  });
  it("track finds latest order", async () => {
    const u = await ensureUser(user({ id: "u_flow" }));
    const o = await trackOrder(u);
    expect(o.restaurant_name).toBeTruthy();
  });
});

describe("geo/eta", () => {
  it("haversine is sane", () => {
    const d = haversineKm({ lat: 12.97, lng: 77.59 }, { lat: 12.98, lng: 77.6 });
    expect(d).toBeGreaterThan(0.5);
    expect(d).toBeLessThan(3);
  });
  it("travel time clamped", () => {
    expect(travelMinutes(0.1)).toBe(8);
    expect(travelMinutes(100)).toBe(75);
  });
  it("eta = prep + travel", () => {
    const e = etaMinutes({ lat: 12.97, lng: 77.59 }, { lat: 13.0, lng: 77.7 }, 15);
    expect(e.eta).toBe(15 + e.travel);
  });
});

