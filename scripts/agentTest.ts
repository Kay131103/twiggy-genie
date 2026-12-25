/** Live agent test: runs one intent through /api/eval/chat and prints the trace. */
const BASE = "http://localhost:3000";

async function main() {
  const tok = await (
    await fetch(`${BASE}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
    })
  ).json().then((d) => d.token);

  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/eval/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
    body: JSON.stringify({
      messages: [{ role: "user", content: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" }],
    }),
  });
  const d = await res.json();
  console.log("latency:", ((Date.now() - t0) / 1000).toFixed(1) + "s");
  console.log("\nTOOLS:");
  for (const t of d.tool_trace ?? []) console.log(` - ${t.tool}(${JSON.stringify(t.args).slice(0, 80)}) → ${t.ok ? "ok" : "ERR"}: ${t.brief}`);
  console.log("\nREPLY:\n" + (d.reply ?? JSON.stringify(d)));
  if (d.usage) console.log("\nusage:", JSON.stringify(d.usage));
}
main();
