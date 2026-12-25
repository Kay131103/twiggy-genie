import { createClient } from "@libsql/client";
async function main() {
  const c = createClient({ url: "file:data/twiggy.db" });
  const users = await c.execute("SELECT COUNT(*) n FROM users WHERE email LIKE 'eval_%'");
  const orders = await c.execute("SELECT COUNT(*) n FROM orders");
  console.log("eval users:", users.rows[0].n, "orders:", orders.rows[0].n);
}
main();
