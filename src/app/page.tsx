"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";

// ---------------- shared ----------------

const TOKEN_KEY = "twiggy_token";

async function api(token: string, path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "egg", "gluten", "soy", "shellfish"];
const DIETS = [
  { v: "veg", l: "🥬 Vegetarian" },
  { v: "eggetarian", l: "🍳 Eggetarian" },
  { v: "nonveg", l: "🍗 Non-veg" },
  { v: "jain", l: "🙏 Jain" },
];

// ---------------- auth ----------------

function AuthScreen({ onAuthed }: { onAuthed: (token: string) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [allergies, setAllergies] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const url = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const body =
        mode === "login"
          ? { email, password }
          : { email, password, name, city, diet, allergens: allergies, budget: 500 };
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong");
      localStorage.setItem(TOKEN_KEY, data.token);
      onAuthed(data.token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-[#14161b] p-8 shadow-2xl">
        <h1 className="mb-1 text-2xl font-bold tracking-tight">
          🧞 Twiggy <span className="text-orange-400">Genie</span>
        </h1>
        <p className="mb-6 text-sm text-neutral-400">
          Order food by chatting — powered by the Twiggy MCP server.
        </p>
        <div className="mb-5 flex gap-2 rounded-lg bg-neutral-800/60 p-1 text-sm">
          {(["signup", "login"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex-1 rounded-md px-3 py-1.5 capitalize ${
                mode === m ? "bg-orange-500 font-medium text-black" : "text-neutral-300"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="space-y-3">
          {mode === "signup" && (
            <input
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-orange-500"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <input
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-orange-500"
            placeholder="Email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-orange-500"
            placeholder="Password (min 6 chars)"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {mode === "signup" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {CITIES.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setCity(c)}
                    className={`rounded-lg border px-2 py-1.5 text-xs ${
                      city === c
                        ? "border-orange-500 bg-orange-500/10 text-orange-300"
                        : "border-neutral-700 text-neutral-300"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {DIETS.map((d) => (
                  <button
                    type="button"
                    key={d.v}
                    onClick={() => setDiet(d.v)}
                    className={`rounded-lg border px-2 py-1.5 text-xs ${
                      diet === d.v
                        ? "border-orange-500 bg-orange-500/10 text-orange-300"
                        : "border-neutral-700 text-neutral-300"
                    }`}
                  >
                    {d.l}
                  </button>
                ))}
              </div>
              <div>
                <p className="mb-1.5 text-xs text-neutral-400">Allergies (we hard-block these):</p>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => (
                    <button
                      type="button"
                      key={a}
                      onClick={() =>
                        setAllergies((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]))
                      }
                      className={`rounded-full border px-2.5 py-1 text-xs ${
                        allergies.includes(a)
                          ? "border-red-500 bg-red-500/10 text-red-300"
                          : "border-neutral-700 text-neutral-400"
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {error && <p className="text-sm text-red-400">{error}</p>}
          <button
            disabled={busy}
            className="w-full rounded-lg bg-orange-500 py-2.5 text-sm font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            {busy ? "..." : mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------- cart panel ----------------

interface CartItem {
  dish_id: string;
  name: string;
  qty: number;
  unit_price: number;
  veg_type: string;
  allergens: string[];
}
interface Cart {
  restaurant_name: string | null;
  items: CartItem[];
  total: number;
  eta_min: number | null;
  budget: number;
  item_count: number;
}

function CartPanel({ token, refreshKey }: { token: string; refreshKey: number }) {
  const [cart, setCart] = useState<Cart | null>(null);

  useEffect(() => {
    api(token, "/api/cart")
      .then(setCart)
      .catch(() => {});
  }, [token, refreshKey]);

  const vegDot = (v: string) =>
    v === "veg" ? "🟢" : v === "egg" ? "🟡" : "🔴";

  return (
    <div className="rounded-xl border border-neutral-800 bg-[#14161b] p-4">
      <h2 className="mb-3 flex items-center justify-between text-sm font-semibold text-neutral-300">
        🛒 Cart
        {cart?.item_count ? (
          <span className="text-xs font-normal text-neutral-500">{cart.item_count} items</span>
        ) : null}
      </h2>
      {!cart || cart.items.length === 0 ? (
        <p className="text-xs text-neutral-500">Empty. Ask Genie to order something!</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-orange-300">{cart.restaurant_name}</p>
          <ul className="space-y-1.5 text-xs">
            {cart.items.map((i) => (
              <li key={i.dish_id} className="flex items-start justify-between gap-2">
                <span className="text-neutral-300">
                  {vegDot(i.veg_type)} {i.qty}× {i.name}
                  {i.allergens.length > 0 && (
                    <span className="ml-1 text-[10px] text-neutral-500">
                      ({i.allergens.join(", ")})
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-neutral-400">₹{i.unit_price * i.qty}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between border-t border-neutral-800 pt-2 text-sm font-semibold">
            <span>Total</span>
            <span className={cart.total > 2000 ? "text-red-400" : "text-orange-300"}>
              ₹{cart.total}
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            ETA ~{cart.eta_min} min · budget ₹{cart.budget}
            {cart.total > 2000 && (
              <span className="ml-1 text-red-400">· needs re-confirm (over ₹2,000)</span>
            )}
          </p>
        </>
      )}
    </div>
  );
}

// ---------------- orders panel ----------------

interface OrderLite {
  id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_min: number;
}
interface TrackEvent {
  id: string;
  status: string;
}

const STATUS_COLOR: Record<string, string> = {
  PLACED: "text-blue-300",
  ACCEPTED: "text-sky-300",
  PREPARING: "text-amber-300",
  OUT_FOR_DELIVERY: "text-orange-300",
  DELIVERED: "text-green-400",
  CANCELLED: "text-red-400",
};

function OrdersPanel({ token, refreshKey }: { token: string; refreshKey: number }) {
  const [orders, setOrders] = useState<OrderLite[]>([]);
  const [live, setLive] = useState<TrackEvent | null>(null);

  useEffect(() => {
    api(token, "/api/orders")
      .then((d) => setOrders(d.orders || []))
      .catch(() => {});
  }, [token, refreshKey]);

  const track = async (id: string) => {
    const data = await api(token, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ action: "track", order_id: id }),
    });
    setLive({ id: data.id, status: data.status });
    // poll every 3s while the panel is open
    const timer = setInterval(async () => {
      try {
        const d = await api(token, "/api/orders", {
          method: "POST",
          body: JSON.stringify({ action: "track", order_id: id }),
        });
        setLive({ id: d.id, status: d.status });
        if (d.status === "DELIVERED" || d.status === "CANCELLED") clearInterval(timer);
      } catch {
        clearInterval(timer);
      }
    }, 3000);
  };

  return (
    <div className="rounded-xl border border-neutral-800 bg-[#14161b] p-4">
      <h2 className="mb-3 text-sm font-semibold text-neutral-300">📦 Orders</h2>
      {orders.length === 0 ? (
        <p className="text-xs text-neutral-500">No orders yet.</p>
      ) : (
        <ul className="space-y-2 text-xs">
          {orders.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-2">
              <div>
                <p className="text-neutral-300">{o.restaurant_name}</p>
                <p className={`font-medium ${STATUS_COLOR[o.status] ?? "text-neutral-400"}`}>
                  {o.id} · {o.status}
                </p>
              </div>
              <button
                onClick={() => track(o.id)}
                className="rounded-md border border-neutral-700 px-2 py-1 text-[11px] hover:border-orange-500 hover:text-orange-300"
              >
                track
              </button>
            </li>
          ))}
        </ul>
      )}
      {live && (
        <p className="mt-2 rounded-md bg-neutral-800/60 px-2 py-1.5 text-[11px] text-neutral-300">
          Live: <span className={STATUS_COLOR[live.status]}>{live.status}</span>
          {live.status !== "DELIVERED" && live.status !== "CANCELLED" && " …"}
        </p>
      )}
    </div>
  );
}

// ---------------- profile panel ----------------

function ProfilePanel({
  token,
  user,
  onSaved,
}: {
  token: string;
  user: UserLite;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(user.address);
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState(user.diet);
  const [allergies, setAllergies] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    await api(token, "/api/profile", {
      method: "PUT",
      body: JSON.stringify({ address, city, diet, allergens: allergies, budget }),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    onSaved();
  };

  return (
    <div className="rounded-xl border border-neutral-800 bg-[#14161b] p-4">
      <button
        className="flex w-full items-center justify-between text-sm font-semibold text-neutral-300"
        onClick={() => setOpen((o) => !o)}
      >
        👤 Profile{" "}
        <span className="text-xs text-neutral-500">{open ? "hide" : "edit"}</span>
      </button>
      {!open ? (
        <p className="mt-2 text-xs text-neutral-500">
          {user.name || user.email} · {user.diet} · allergies: {user.allergens.join(", ") || "none"} · budget ₹{user.budget}
        </p>
      ) : (
        <div className="mt-3 space-y-2 text-xs">
          <input
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5"
            placeholder="Delivery address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            {CITIES.map((c) => (
              <button
                key={c}
                onClick={() => setCity(c)}
                className={`rounded-md border px-2 py-1 text-[11px] ${
                  city === c ? "border-orange-500 text-orange-300" : "border-neutral-700 text-neutral-400"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {DIETS.map((d) => (
              <button
                key={d.v}
                onClick={() => setDiet(d.v)}
                className={`rounded-md border px-2 py-1 text-[11px] ${
                  diet === d.v ? "border-orange-500 text-orange-300" : "border-neutral-700 text-neutral-400"
                }`}
              >
                {d.l}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {ALLERGENS.map((a) => (
              <button
                key={a}
                onClick={() =>
                  setAllergies((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]))
                }
                className={`rounded-full border px-2 py-0.5 text-[11px] ${
                  allergies.includes(a) ? "border-red-500 text-red-300" : "border-neutral-700 text-neutral-500"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-neutral-400">Budget ₹</span>
            <input
              type="number"
              className="w-24 rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1"
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
            />
          </div>
          <button onClick={save} className="rounded-lg bg-orange-500 px-3 py-1.5 font-medium text-black">
            {saved ? "Saved ✓" : "Save profile"}
          </button>
        </div>
      )}
    </div>
  );
}

interface UserLite {
  name: string;
  email: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
}

// ---------------- chat ----------------

interface ToolPartBase {
  state: string;
}

function ToolTrace({ part }: { part: any }) {
  const name = part.type.replace(/^tool-/, "");
  const state = (part as ToolPartBase).state;
  const input = part.input ?? {};
  const output = part.output;
  const label: Record<string, string> = {
    search_restaurants: "🔎 search_restaurants",
    get_menu: "📋 get_menu",
    add_to_cart: "🛒 add_to_cart",
    view_cart: "👁 view_cart",
    preview_order: "🧾 preview_order",
    place_order: "✅ place_order",
    track_order: "📍 track_order",
    cancel_order: "❌ cancel_order",
    past_orders: "🕘 past_orders",
  };
  const argBrief = Object.entries(input)
    .slice(0, 2)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
  const isRunning = state === "input-streaming" || state === "input-available";
  let outBrief = "";
  if (state === "output-available" && output) {
    const s = typeof output === "string" ? output : JSON.stringify(output);
    try {
      const j = JSON.parse(s.replace(/^[^\[]*(\{[\s\S]*\})[^\]]*$/, "$1"));
      if (j.results) outBrief = `${j.results.length} found`;
      else if (j.dishes) outBrief = `${j.dishes.length} dishes · open=${j.restaurant?.open_now}`;
      else if (j.items) outBrief = `${j.items.length} items · ₹${j.total}`;
      else if (j.confirmation_id) outBrief = `confirm ₹${j.total}${j.budget_warning ? " ⚠️" : ""}`;
      else if (j.status) outBrief = j.status;
      else outBrief = s.slice(0, 60);
    } catch {
      outBrief = s.slice(0, 60);
    }
  }
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-[11px] text-neutral-400">
      <span className="font-mono text-orange-300">{label[name] ?? name}</span>
      {argBrief && <span className="ml-2 font-mono text-neutral-500">{argBrief}</span>}
      {isRunning && <span className="ml-2 text-neutral-500">running…</span>}
      {state === "output-available" && (
        <span className={`ml-2 font-mono ${String(output).includes("Blocked") || String(output).includes("Error") ? "text-red-400" : "text-green-500"}`}>
          {outBrief}
        </span>
      )}
      {state === "output-available" && String(output).includes("Blocked") && (
        <p className="mt-1 text-red-400">{String(output).slice(0, 140)}</p>
      )}
    </div>
  );
}

function ChatArea({
  token,
  onActivity,
}: {
  token: string;
  onActivity: () => void;
}) {
  const transportRef = useRef(
    new DefaultChatTransport({
      api: "/api/chat",
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  const { messages, sendMessage, status, error, stop } = useChat({ transport: transportRef.current });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);
  useEffect(() => {
    if (status === "ready") onActivity();
  }, [status, onActivity]);

  const busy = status === "submitted" || status === "streaming";

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-neutral-800 bg-[#14161b]">
      <div ref={scrollRef} className="chat-scroll flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 && (
          <div className="mt-10 text-center text-sm text-neutral-500">
            <p className="text-4xl">🧞</p>
            <p className="mt-3 font-medium text-neutral-300">Hey! I&apos;m Genie.</p>
            <p>Tell me what you&apos;re craving — e.g.</p>
            <p className="mt-2 font-mono text-xs text-neutral-400">
              &ldquo;order something spicy under ₹300, no peanuts, I&apos;m vegetarian&rdquo;
            </p>
            <p className="font-mono text-xs text-neutral-400">
              &ldquo;chicken biryani for two from a top-rated place&rdquo;
            </p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
            {m.role === "user" ? (
              <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-orange-500/90 px-3.5 py-2 text-sm text-black">
                {m.parts
                  .filter((p) => p.type === "text")
                  .map((p, i) => (
                    <span key={i}>{(p as any).text}</span>
                  ))}
              </div>
            ) : (
              <div className="max-w-[95%] space-y-2">
                {m.parts
                  .filter((p) => p.type.startsWith("tool-"))
                  .map((p: any, i) => (
                    <ToolTrace key={i} part={p} />
                  ))}
                {m.parts
                  .filter((p) => p.type === "text" && (p as any).text)
                  .map((p: any, i) => (
                    <div
                      key={i}
                      className="rounded-2xl rounded-bl-sm bg-neutral-800/80 px-3.5 py-2 text-sm leading-relaxed"
                    >
                      {p.text}
                    </div>
                  ))}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="flex gap-1 pl-2 text-neutral-500">
            <span className="typing-dot">●</span>
            <span className="typing-dot" style={{ animationDelay: "0.2s" }}>●</span>
            <span className="typing-dot" style={{ animationDelay: "0.4s" }}>●</span>
          </div>
        )}
        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">
            {error.message || "Something went wrong"}
          </p>
        )}
      </div>
      <form
        className="flex gap-2 border-t border-neutral-800 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim() || busy) return;
          sendMessage({ text: input });
          setInput("");
        }}
      >
        <input
          className="flex-1 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-orange-500"
          placeholder={busy ? "Genie is thinking…" : "e.g. make it two, but less spicy"}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        {busy ? (
          <button type="button" onClick={stop} className="rounded-lg bg-neutral-700 px-4 text-sm">
            Stop
          </button>
        ) : (
          <button className="rounded-lg bg-orange-500 px-4 text-sm font-semibold text-black hover:bg-orange-400">
            Send
          </button>
        )}
      </form>
    </div>
  );
}

// ---------------- app shell ----------------

export default function Page() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<UserLite | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadUser = useCallback(async (t: string) => {
    try {
      const d = await api(t, "/api/profile");
      setUser(d.user);
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
    }
  }, []);

  useEffect(() => {
    const t = localStorage.getItem(TOKEN_KEY);
    if (t) {
      setToken(t);
      loadUser(t);
    }
    setReady(true);
  }, [loadUser]);

  if (!ready) return null;
  if (!token || !user) return <AuthScreen onAuthed={(t) => { setToken(t); loadUser(t); }} />;

  return (
    <div className="mx-auto flex h-screen max-w-6xl flex-col gap-3 p-3">
      <header className="flex items-center justify-between px-1">
        <h1 className="text-lg font-bold">
          🧞 Twiggy <span className="text-orange-400">Genie</span>
          <span className="ml-2 rounded bg-neutral-800 px-2 py-0.5 align-middle text-[10px] font-normal text-neutral-400">
            over MCP
          </span>
        </h1>
        <div className="text-xs text-neutral-500">
          {user.name || user.email} ·{" "}
          <button
            className="underline hover:text-orange-300"
            onClick={() => {
              localStorage.removeItem(TOKEN_KEY);
              location.reload();
            }}
          >
            log out
          </button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-[1fr_320px]">
        <ChatArea token={token} onActivity={() => setRefreshKey((k) => k + 1)} />
        <aside className="min-h-0 space-y-3 overflow-y-auto md:pr-1">
          <CartPanel token={token} refreshKey={refreshKey} />
          <OrdersPanel token={token} refreshKey={refreshKey} />
          <ProfilePanel token={token} user={user} onSaved={() => loadUser(token)} />
        </aside>
      </div>
    </div>
  );
}
