import { createClient, type Client } from "@libsql/client";
import { mkdirSync } from "node:fs";
import path from "node:path";
import restaurants from "../../dataset/restaurants.json";
import dishes from "../../dataset/dishes.json";
import { CITY_CENTROIDS } from "@/lib/geo";

/**
 * Database layer. SQLite (libsql) in dev via file:, hosted Turso in prod via env vars.
 * All persistence flows through this module; the rest of the app never touches SQL.
 */

let client: Client | null = null;

export function db(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL || localFileUrl();
  client = createClient({
    url,
    authToken: process.env.TURSO_AUTH_TOKEN || undefined,
  });
  return client;
}

function localFileUrl(): string {
  const dir = path.join(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  return "file:" + path.join(dir, "twiggy.db");
}

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  open_from: number; // hour (IST)
  open_to: number;
  is_open: number; // 0/1
  price_band: number;
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: number;
  spice_level: number;
  allergens: string; // JSON array
  price: number;
  prep_minutes: number;
  rating: number;
}

let ready: Promise<void> | null = null;

/** Create tables and seed from the dataset on first boot. Idempotent. */
export function initDb(): Promise<void> {
  if (!ready) {
    ready = doInit().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

async function doInit() {
  const d = db();
  await d.execute(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT DEFAULT '',
    address TEXT DEFAULT '',
    city TEXT DEFAULT '',
    lat REAL,
    lng REAL,
    diet TEXT DEFAULT 'veg',
    allergens TEXT DEFAULT '[]',
    budget INTEGER DEFAULT 500,
    created_at INTEGER NOT NULL
  )`);
  await d.execute(`CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  await d.execute(`CREATE TABLE IF NOT EXISTS restaurants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    cuisine TEXT NOT NULL,
    description TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    rating REAL NOT NULL,
    open_hours TEXT NOT NULL,
    open_from INTEGER NOT NULL,
    open_to INTEGER NOT NULL,
    is_open INTEGER NOT NULL,
    price_band INTEGER NOT NULL
  )`);
  await d.execute(`CREATE TABLE IF NOT EXISTS dishes (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    name TEXT NOT NULL,
    veg_type TEXT NOT NULL,
    jain_friendly INTEGER NOT NULL,
    spice_level INTEGER NOT NULL,
    allergens TEXT NOT NULL,
    price INTEGER NOT NULL,
    prep_minutes INTEGER NOT NULL,
    rating REAL NOT NULL
  )`);
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_dishes_rest ON dishes(restaurant_id)`);
  await d.execute(`CREATE TABLE IF NOT EXISTS cart_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id),
    restaurant_id TEXT NOT NULL,
    dish_id TEXT NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1,
    UNIQUE(user_id, dish_id)
  )`);
  await d.execute(`CREATE TABLE IF NOT EXISTS confirmations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    restaurant_id TEXT NOT NULL,
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    eta_min INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
  )`);
  await d.execute(`CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    restaurant_id TEXT NOT NULL,
    restaurant_name TEXT NOT NULL,
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    eta_min INTEGER NOT NULL,
    status TEXT NOT NULL,
    placed_at INTEGER NOT NULL,
    delivered_at INTEGER,
    cancelled_at INTEGER,
    address TEXT NOT NULL,
    city TEXT NOT NULL
  )`);
  await d.execute(`CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, placed_at)`);

  // Seed restaurants + dishes if empty
  const existing = await d.execute("SELECT COUNT(*) AS n FROM restaurants");
  const n = Number(existing.rows[0]?.n ?? 0);
  if (n === 0) {
    await seed(d);
  }
}

async function seed(d: Client) {
  const cityCentroids = CITY_CENTROIDS;
  void cityCentroids;
  const stmts: { sql: string; args: unknown[] }[] = [];
  for (const r of restaurants as any[]) {
    const [from, to] = parseHours(r.open_hours);
    stmts.push({
      sql: "INSERT OR REPLACE INTO restaurants VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      args: [
        r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating,
        r.open_hours, from, to, r.is_open ? 1 : 0, r.price_band,
      ],
    });
  }
  for (const x of dishes as any[]) {
    stmts.push({
      sql: "INSERT OR REPLACE INTO dishes VALUES (?,?,?,?,?,?,?,?,?,?)",
      args: [
        x.id, x.restaurant_id, x.name, x.veg_type, x.jain_friendly ? 1 : 0,
        x.spice_level, JSON.stringify(x.allergens), x.price, x.prep_minutes, x.rating,
      ],
    });
  }
  const CHUNK = 200;
  for (let i = 0; i < stmts.length; i += CHUNK) {
    await d.batch(stmts.slice(i, i + CHUNK) as any, "write");
  }
}

function parseHours(s: string): [number, number] {
  // "10:00-23:00" → [10, 23]
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(s || "");
  if (!m) return [10, 23];
  return [Number(m[1]) + Number(m[2]) / 60, Number(m[3]) + Number(m[4]) / 60];
}
