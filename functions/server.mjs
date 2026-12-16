import { pathToFileURL } from "node:url";
import { connectDatabase } from "./db/connection.mjs";
import { store } from "./models/workspace.mjs";
import { runWorker } from "./workers/email.mjs";
import { createApp } from "./routes/http.mjs";
export { createApp };

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT || 3000);
  const origin = new URL(
    process.env.PUBLIC_ORIGIN || "http://localhost:" + port,
  ).origin;
  const pool = connectDatabase();
  try {
    await pool.execute("SELECT id FROM transaction_lock WHERE id=1");
  } catch (error) {
    await pool.end();
    if (error.code === "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED")
      throw new Error(
        "MySQL requires TLS or a trusted RSA key. Set MYSQL_TLS or MYSQL_SERVER_PUBLIC_KEY_FILE in .env.server.",
      );
    throw error;
  }
  let running = false,
    timer,
    closing = false;
  const s = store(pool, wake);
  async function tick() {
    if (running || closing) return;
    running = true;
    try {
      await runWorker(s);
    } catch (error) {
      console.error("Queue pass failed", error.code || error.name);
    } finally {
      running = false;
    }
  }
  function wake() {
    clearTimeout(timer);
    timer = setTimeout(tick, 0);
  }
  const recovery = setInterval(tick, 15000);
  const server = createApp(s, origin);
  server.listen(port, process.env.HOST || "127.0.0.1", () => {
    console.log("MailFlow listening on port " + port);
    wake();
  });
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      closing = true;
      clearInterval(recovery);
      clearTimeout(timer);
      server.close(async () => {
        while (running) await new Promise((resolve) => setTimeout(resolve, 50));
        await pool.end();
      });
    });
}
