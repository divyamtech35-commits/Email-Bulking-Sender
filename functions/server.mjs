import { pathToFileURL } from "node:url";
import { connectAppwrite } from "./models/appwrite-workspace.mjs";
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
  let running = false,
    timer,
    closing = false;
  const externalWorker = process.env.EXTERNAL_WORKER === "true";
  const s = connectAppwrite(wake);
  await s.initialize();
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
    if (externalWorker) return;
    clearTimeout(timer);
    timer = setTimeout(tick, 0);
  }
  const recovery = externalWorker ? null : setInterval(tick, 60000);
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
      server.close();
    });
}
