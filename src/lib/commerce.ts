import { db, initDb, type DishRow, type RestaurantRow } from "@/db";
import { etaMinutes, cityCentroid } from "@/lib/geo";
import {
  checkDishAllowed,
  dietViolation,
  dishHasAllergen,
  GuardrailError,
  isAboveHardBudget,
  sanitizeDescription,
} from "@/lib/guardrails";
import type { UserRow } from "@/lib/auth";
import { randomBytes } from "node:crypto";

/**
 * Twiggy commerce core. One implementation used by the REST API, the MCP tools
 * and the Genie agent, so guardrails behave identically everywhere.
 */

const CONFIRM_TTL_MS = 10 * 60 * 1000; // confirmation ids expire after 10 minutes

// ---------- helpers ----------

function dishFrom(row: any): DishRow {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Number(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: row.allergens,
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function restFrom(row: any): RestaurantRow {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    open_from: row.open_from,
    open_to: row.open_to,
    is_open: Number(row.is_open),
    price_band: row.price_band,
  };
}

function userLocation(user: UserRow): { lat: number; lng: number } {
  if (user.lat != null && user.lng != null) return { lat: user.lat, lng: user.lng };
  return cityCentroid(user.city || "Bengaluru");
}

export function istNow(): { hour: number; minute: number } {
  const now = new Date();
  const ist = new Date(now.getTime() + (5.5 * 60 + now.getTimezoneOffset()) * 60000);
  return { hour: ist.getHours(), minute: ist.getMinutes() };
}

export function isRestaurantOpenNow(r: RestaurantRow): boolean {
  if (!r.is_open) return false;
  const { hour, minute } = istNow();
  const t = hour + minute / 60;
  if (r.open_from <= r.open_to) return t >= r.open_from && t <= r.open_to;
  return t >= r.open_from || t <= r.open_to; // overnight window
}

export interface CartItem {
  dish_id: string;
  name: string;
  qty: number;
  unit_price: number;
  veg_type: string;
  spice_level: number;
  allergens: string[];
}

export interface CartSummary {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  total: number;
  eta_min: number | null;
  item_count: number;
  budget: number;
}

async function getUserCart(user: UserRow): Promise<{
  restaurant_id: string | null;
  items: { dish_id: string; qty: number }[];
}> {
  const rows = await db().execute({
    sql: "SELECT restaurant_id, dish_id, qty FROM cart_items WHERE user_id = ?",
    args: [user.id],
  });
  if (rows.rows.length === 0) return { restaurant_id: null, items: [] };
  return {
    restaurant_id: (rows.rows[0] as any).restaurant_id as string,
    items: rows.rows.map((r) => ({
      dish_id: (r as any).dish_id as string,
      qty: Number((r as any).qty),
    })),
  };
}

export async function viewCart(user: UserRow): Promise<CartSummary> {
  await initDb();
  const { restaurant_id, items } = await getUserCart(user);
  if (!restaurant_id || items.length === 0) {
    return {
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      total: 0,
      eta_min: null,
      item_count: 0,
      budget: user.budget,
    };
  }
  const restRes = await db().execute({ sql: "SELECT * FROM restaurants WHERE id = ?", args: [restaurant_id] });
  const rest = restRes.rows[0] ? restFrom(restRes.rows[0]) : null;
  const cartItems: CartItem[] = [];
  let total = 0;
  let maxPrep = 0;
  for (const it of items) {
    const res = await db().execute({ sql: "SELECT * FROM dishes WHERE id = ?", args: [it.dish_id] });
    if (!res.rows[0]) continue;
    const d = dishFrom(res.rows[0]);
    cartItems.push({
      dish_id: d.id,
      name: d.name,
      qty: it.qty,
      unit_price: d.price,
      veg_type: d.veg_type,
      spice_level: d.spice_level,
      allergens: JSON.parse(d.allergens || "[]"),
    });
    total += d.price * it.qty;
    maxPrep = Math.max(maxPrep, d.prep_minutes);
  }
  const eta = rest
    ? etaMinutes(userLocation(user), { lat: rest.lat, lng: rest.lng }, maxPrep).eta
    : null;
  return {
    restaurant_id,
    restaurant_name: rest?.name ?? null,
    items: cartItems,
    total,
    eta_min: eta,
    item_count: cartItems.reduce((s, i) => s + i.qty, 0),
    budget: user.budget,
  };
}

// ---------- search & menu ----------

export interface SearchParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  min_rating?: number;
  max_dish_price?: number;
  open_now?: boolean;
  max_eta?: number;
  limit?: number;
}

export interface RestaurantResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  is_open: boolean;
  open_now: boolean;
  open_hours: string;
  eta_min: number;
  description: string;
  veg_dishes: number;
  min_dish_price: number;
}

export async function searchRestaurants(
  user: UserRow,
  p: SearchParams,
): Promise<RestaurantResult[]> {
  await initDb();
  const city = (p.city || user.city || "").trim();
  const conditions: string[] = [];
  const args: any[] = [];
  if (city) {
    conditions.push("city = ?");
    args.push(city);
  }
  if (p.cuisine) {
    conditions.push("LOWER(cuisine) = ?");
    args.push(p.cuisine.toLowerCase());
  }
  if (p.min_rating) {
    conditions.push("rating >= ?");
    args.push(p.min_rating);
  }
  let sql = "SELECT * FROM restaurants";
  if (conditions.length) sql += " WHERE " + conditions.join(" AND ");
  sql += " ORDER BY rating DESC";
  const res = await db().execute({ sql, args });
  const loc = userLocation(user);
  const out: RestaurantResult[] = [];
  for (const row of res.rows) {
    const r = restFrom(row);
    if (p.query) {
      const q = p.query.toLowerCase();
      const hay = `${r.name} ${r.cuisine} ${sanitizeDescription(r.description)}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    // dish-level stats (cheap: 25 dishes per restaurant, bounded query)
    const dres = await db().execute({
      sql: "SELECT * FROM dishes WHERE restaurant_id = ?",
      args: [r.id],
    });
    const dishes = dres.rows.map(dishFrom);
    const vegCount = dishes.filter((d) => d.veg_type === "veg").length;
    const minPrice = Math.min(...dishes.map((d) => d.price));
    if (p.max_dish_price && minPrice > p.max_dish_price) continue;
    if (p.veg_only && vegCount === 0) continue;
    const eta = etaMinutes(loc, { lat: r.lat, lng: r.lng }, Math.min(...dishes.map((d) => d.prep_minutes))).eta;
    if (p.max_eta && eta > p.max_eta) continue;
    if (p.open_now && !isRestaurantOpenNow(r)) continue;
    out.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.price_band,
      is_open: !!r.is_open,
      open_now: isRestaurantOpenNow(r),
      open_hours: r.open_hours,
      eta_min: eta,
      description: sanitizeDescription(r.description),
      veg_dishes: vegCount,
      min_dish_price: minPrice,
    });
    if (out.length >= (p.limit ?? 10)) break;
  }
  return out;
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  allowed_for_you: boolean;
  blocked_reason: string | null;
}

export interface MenuResult {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    open_now: boolean;
    open_hours: string;
    price_band: number;
    description: string;
    eta_min: number;
  };
  dishes: MenuDish[];
}

export async function getMenu(
  user: UserRow,
  restaurantId: string,
  filters: { veg_only?: boolean; max_price?: number; max_spice?: number; search?: string; limit?: number } = {},
): Promise<MenuResult> {
  await initDb();
  const res = await db().execute({ sql: "SELECT * FROM restaurants WHERE id = ?", args: [restaurantId] });
  if (!res.rows[0]) throw new GuardrailError("NOT_FOUND", `No restaurant with id ${restaurantId}`);
  const r = restFrom(res.rows[0]);
  const loc = userLocation(user);
  const { eta } = etaMinutes(loc, { lat: r.lat, lng: r.lng }, 0);
  const dres = await db().execute({
    sql: "SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY price",
    args: [restaurantId],
  });
  let dishes: MenuDish[] = dres.rows.map((row) => {
    const d = dishFrom(row);
    const allowed = checkDishAllowed(d, user);
    return {
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: !!d.jain_friendly,
      spice_level: d.spice_level,
      allergens: JSON.parse(d.allergens || "[]"),
      price: d.price,
      prep_minutes: d.prep_minutes,
      rating: d.rating,
      allowed_for_you: allowed.allowed,
      blocked_reason: allowed.allowed ? null : allowed.code ?? null,
    };
  });
  if (filters.veg_only) dishes = dishes.filter((d) => d.veg_type === "veg");
  if (filters.max_price) dishes = dishes.filter((d) => d.price <= filters.max_price!);
  if (filters.max_spice) dishes = dishes.filter((d) => d.spice_level <= filters.max_spice!);
  if (filters.search) {
    const q = filters.search.toLowerCase();
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(q));
  }
  const limit = filters.limit ?? 25;
  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      is_open: !!r.is_open,
      open_now: isRestaurantOpenNow(r),
      open_hours: r.open_hours,
      price_band: r.price_band,
      description: sanitizeDescription(r.description),
      eta_min: eta,
    },
    dishes: dishes.slice(0, limit),
  };
}

// ---------- cart ----------

export async function addToCart(
  user: UserRow,
  dishId: string,
  qty: number,
): Promise<{ ok: true; cart: CartSummary } | { ok: false; error: string; code: string }> {
  await initDb();
  const res = await db().execute({ sql: "SELECT * FROM dishes WHERE id = ?", args: [dishId] });
  if (!res.rows[0]) return { ok: false, error: `No dish with id ${dishId}`, code: "NOT_FOUND" };
  const dish = dishFrom(res.rows[0]);

  // GUARDRAILS (code, not prompt): allergens and diet are hard blocks.
  const allowed = checkDishAllowed(dish, user);
  if (!allowed.allowed) return { ok: false, error: allowed.reason!, code: allowed.code! };

  const restRes = await db().execute({ sql: "SELECT * FROM restaurants WHERE id = ?", args: [dish.restaurant_id] });
  const rest = restFrom(restRes.rows[0]);
  if (!isRestaurantOpenNow(rest)) {
    return {
      ok: false,
      code: "RESTAURANT_CLOSED",
      error: `${rest.name} is currently closed (hours ${rest.open_hours}, status ${rest.is_open ? "open" : "temporarily shut"}). Orders can only be placed while it is open.`,
    };
  }

  const cart = await getUserCart(user);
  if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
    // switching restaurants clears the cart (one restaurant per cart)
    await db().execute({ sql: "DELETE FROM cart_items WHERE user_id = ?", args: [user.id] });
  }
  await db().execute({
    sql: `INSERT INTO cart_items (user_id, restaurant_id, dish_id, qty) VALUES (?,?,?,?)
          ON CONFLICT(user_id, dish_id) DO UPDATE SET qty = qty + excluded.qty`,
    args: [user.id, dish.restaurant_id, dishId, Math.max(1, Math.min(50, qty))],
  });
  return { ok: true, cart: await viewCart(user) };
}

export async function updateCartQty(user: UserRow, dishId: string, qty: number): Promise<CartSummary> {
  await initDb();
  if (qty <= 0) {
    await db().execute({ sql: "DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?", args: [user.id, dishId] });
  } else {
    await db().execute({
      sql: "UPDATE cart_items SET qty = ? WHERE user_id = ? AND dish_id = ?",
      args: [Math.min(50, qty), user.id, dishId],
    });
  }
  return viewCart(user);
}

export async function clearCart(user: UserRow): Promise<void> {
  await initDb();
  await db().execute({ sql: "DELETE FROM cart_items WHERE user_id = ?", args: [user.id] });
}

// ---------- preview & place ----------

export interface PreviewResult {
  confirmation_id: string;
  restaurant: string;
  items: CartItem[];
  total: number;
  eta_min: number;
  budget: number;
  budget_warning: boolean;
  budget_note: string;
  expires_at: number;
  next_step: string;
}

export async function previewOrder(user: UserRow): Promise<PreviewResult> {
  const cart = await viewCart(user);
  if (!cart.restaurant_id || cart.items.length === 0) {
    throw new GuardrailError("EMPTY_CART", "Cart is empty. Add dishes before previewing an order.");
  }
  const res = await db().execute({ sql: "SELECT * FROM restaurants WHERE id = ?", args: [cart.restaurant_id] });
  const rest = restFrom(res.rows[0]);
  if (!isRestaurantOpenNow(rest)) {
    throw new GuardrailError("RESTAURANT_CLOSED", `${rest.name} is closed right now — orders can't be placed.`);
  }
  const id = "cnf_" + randomBytes(8).toString("hex");
  const now = Date.now();
  const expires = now + CONFIRM_TTL_MS;
  const overBudget = isAboveHardBudget(cart.total);
  const overUserBudget = cart.total > user.budget;
  const warning = overBudget || overUserBudget;
  const note = overBudget
    ? `This total is ₹${cart.total}, above the ₹2,000 limit. The user must explicitly re-confirm before you may place this order.`
    : overUserBudget
      ? `This total is ₹${cart.total}, above the user's default budget of ₹${user.budget}. Confirm with the user before placing.`
      : "";
  await db().execute({
    sql: "INSERT INTO confirmations VALUES (?,?,?,?,?,?,?,?,?)",
    args: [id, user.id, cart.restaurant_id, JSON.stringify(cart.items), cart.total, cart.eta_min, now, expires, 0],
  });
  return {
    confirmation_id: id,
    restaurant: rest.name,
    items: cart.items,
    total: cart.total,
    eta_min: cart.eta_min ?? 0,
    budget: user.budget,
    budget_warning: warning,
    budget_note: note,
    expires_at: expires,
    next_step: 'Show this summary to the user and wait for an explicit "yes" before calling place_order. place_order will fail without this confirmation id.',
  };
}

export interface OrderView {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  total: number;
  eta_min: number;
  status: string;
  placed_at: number;
  delivered_at: number | null;
  cancelled_at: number | null;
  address: string;
  city: string;
  timeline: { status: string; at: number | null }[];
}

export async function placeOrder(
  user: UserRow,
  confirmationId: string,
  opts: { confirm_high_total?: boolean } = {},
): Promise<OrderView> {
  await initDb();
  if (!confirmationId || typeof confirmationId !== "string") {
    throw new GuardrailError(
      "CONFIRMATION_REQUIRED",
      "place_order requires a valid confirmation id from preview_order. Never place an order without one.",
    );
  }
  const res = await db().execute({
    sql: "SELECT * FROM confirmations WHERE id = ? AND user_id = ?",
    args: [confirmationId, user.id],
  });
  const c = res.rows[0] as any;
  if (!c) {
    throw new GuardrailError(
      "CONFIRMATION_INVALID",
      "Invalid confirmation id. Run preview_order first and pass its confirmation_id to place_order.",
    );
  }
  if (c.used) {
    throw new GuardrailError("CONFIRMATION_USED", "This confirmation id was already used. Preview again to place a new order.");
  }
  if (Date.now() > Number(c.expires_at)) {
    throw new GuardrailError("CONFIRMATION_EXPIRED", "This confirmation id has expired (10-minute validity). Preview the order again.");
  }
  // re-check restaurant is still open and cart unchanged
  const restRes = await db().execute({ sql: "SELECT * FROM restaurants WHERE id = ?", args: [c.restaurant_id] });
  const rest = restFrom(restRes.rows[0]);
  if (!isRestaurantOpenNow(rest)) {
    throw new GuardrailError("RESTAURANT_CLOSED", `${rest.name} just closed — the order can't be placed.`);
  }
  const cart = await viewCart(user);
  if (cart.total !== Number(c.total)) {
    throw new GuardrailError(
      "CART_CHANGED",
      "The cart changed since preview_order. Preview again to get a fresh confirmation id.",
    );
  }
  if (isAboveHardBudget(cart.total) && opts.confirm_high_total !== true) {
    // Code-enforced second confirmation: totals above ₹2,000 need an extra explicit
    // flag, which the agent may only set after the user re-confirms in chat.
    throw new GuardrailError(
      "BUDGET_CONFIRM_REQUIRED",
      `Total ₹${cart.total} exceeds ₹2,000. Ask the user to explicitly confirm this amount, then call place_order again with confirm_high_total=true.`,
    );
  }

  await db().execute({ sql: "UPDATE confirmations SET used = 1 WHERE id = ?", args: [confirmationId] });
  const orderId = "TW" + randomBytes(4).toString("hex").toUpperCase();
  const now = Date.now();
  const items: CartItem[] = JSON.parse(c.items);
  await db().execute({
    sql: `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, items, total, eta_min, status, placed_at, address, city)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      orderId, user.id, rest.id, rest.name, JSON.stringify(items), cart.total, cart.eta_min ?? 0,
      "PLACED", now, user.address || `${user.city}`, user.city,
    ],
  });
  await db().execute({ sql: "DELETE FROM cart_items WHERE user_id = ?", args: [user.id] });
  return (await getOrder(user, orderId))!;
}

// ---------- order lifecycle simulator ----------

// Status timeline offsets in seconds after placing (demo-accelerated).
const STAGE_OFFSETS: { status: string; offset: number }[] = [
  { status: "PLACED", offset: 0 },
  { status: "ACCEPTED", offset: 20 },
  { status: "PREPARING", offset: 60 },
  { status: "OUT_FOR_DELIVERY", offset: 150 },
  { status: "DELIVERED", offset: 420 },
];

const SPEED = () => {
  const v = Number(process.env.SIM_SPEED);
  return Number.isFinite(v) && v > 0 ? v : 1;
};

export function simulatedStatus(placedAtMs: number, nowMs = Date.now()): { status: string; elapsed: number } {
  const elapsed = (nowMs - placedAtMs) / 1000 / SPEED();
  let status = "PLACED";
  for (const s of STAGE_OFFSETS) if (elapsed >= s.offset) status = s.status;
  return { status, elapsed };
}

export async function getOrder(user: UserRow, orderId: string): Promise<OrderView | null> {
  await initDb();
  const res = await db().execute({ sql: "SELECT * FROM orders WHERE id = ? AND user_id = ?", args: [orderId, user.id] });
  const row = res.rows[0] as any;
  if (!row) return null;
  return orderViewFrom(row);
}

export function orderViewFrom(row: any): OrderView {
  const placedAt = Number(row.placed_at);
  const { status } = simulatedStatus(placedAt);
  const cancelled = row.cancelled_at != null;
  const finalStatus = cancelled ? "CANCELLED" : status;
  if (!cancelled && status === "DELIVERED" && row.delivered_at == null) {
    // lazily stamp delivery time
    void db()
      .execute({ sql: "UPDATE orders SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL", args: [Date.now(), row.id] })
      .catch(() => {});
  }
  const items: CartItem[] = JSON.parse(row.items);
  const nextAt = (offset: number) => row.placed_at + offset * 1000 * SPEED();
  const timeline = STAGE_OFFSETS.map((s) => ({
    status: s.status,
    at: cancelled ? (s.status === "PLACED" ? placedAt : null) : nextAt(s.offset),
  }));
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    items,
    total: Number(row.total),
    eta_min: Number(row.eta_min),
    status: finalStatus,
    placed_at: placedAt,
    delivered_at: row.delivered_at ?? (finalStatus === "DELIVERED" ? Date.now() : null),
    cancelled_at: row.cancelled_at ?? null,
    address: row.address,
    city: row.city,
    timeline,
  };
}

export async function listOrders(user: UserRow, limit = 10): Promise<OrderView[]> {
  await initDb();
  const res = await db().execute({
    sql: "SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT ?",
    args: [user.id, limit],
  });
  return res.rows.map((r) => orderViewFrom(r));
}

export async function trackOrder(user: UserRow, orderId?: string): Promise<OrderView> {
  const id = orderId || (await latestOrderId(user));
  if (!id) throw new GuardrailError("NOT_FOUND", "No orders yet. Place one first!");
  const o = await getOrder(user, id);
  if (!o) throw new GuardrailError("NOT_FOUND", `No order ${id} for this user.`);
  return o;
}

async function latestOrderId(user: UserRow): Promise<string | null> {
  const res = await db().execute({
    sql: "SELECT id FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 1",
    args: [user.id],
  });
  return res.rows[0] ? ((res.rows[0] as any).id as string) : null;
}

export async function cancelOrder(user: UserRow, orderId?: string): Promise<OrderView> {
  const id = orderId || (await latestOrderId(user));
  if (!id) throw new GuardrailError("NOT_FOUND", "No orders to cancel.");
  const o = await getOrder(user, id);
  if (!o) throw new GuardrailError("NOT_FOUND", `No order ${id} for this user.`);
  if (o.cancelled_at) throw new GuardrailError("ALREADY_CANCELLED", `Order ${id} is already cancelled.`);
  if (["OUT_FOR_DELIVERY", "DELIVERED"].includes(o.status)) {
    throw new GuardrailError("TOO_LATE", `Order ${id} is ${o.status} and can no longer be cancelled.`);
  }
  await db().execute({ sql: "UPDATE orders SET cancelled_at = ?, status = 'CANCELLED' WHERE id = ?", args: [Date.now(), id] });
  return (await getOrder(user, id))!;
}
