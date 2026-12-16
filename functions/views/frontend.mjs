import { readFile } from "node:fs/promises";
import { extname } from "node:path";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const root = new URL("../../dist/", import.meta.url);
export async function serveFrontend(req, res, path) {
  if (!["GET", "HEAD"].includes(req.method))
    throw Object.assign(new Error("Method not allowed."), { code: 405 });
  const file = path === "/" ? "index.html" : path.slice(1);
  if (!/^(?:assets\/)?[a-zA-Z0-9_.-]+$/.test(file) || !types[extname(file)])
    throw Object.assign(new Error("Page not found."), { code: 404 });
  const data = await readFile(new URL(file, root));
  res.writeHead(200, { "Content-Type": types[extname(file)] });
  res.end(req.method === "HEAD" ? undefined : data);
}
