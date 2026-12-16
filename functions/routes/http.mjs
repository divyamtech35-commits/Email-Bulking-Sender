import { createServer } from "node:http";
import { auth, currentUser } from "../controllers/auth.mjs";
import { manage } from "../controllers/workspace.mjs";
import { serveFrontend } from "../views/frontend.mjs";

const authOps = new Set(["me", "login", "logout", "recover", "reset"]);
const allowedFiles = /\.(csv|xlsx|pdf|docx|jpe?g|png)$/i;
const json = (res, status, data) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
};
const fail = (code, message) => Object.assign(Error(message), { code });
async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw fail(413, "Request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function message(req) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw fail(415, "Expected JSON.");
  try {
    return JSON.parse((await body(req, 1024 * 1024)).toString());
  } catch (error) {
    if (error.code) throw error;
    throw fail(400, "Invalid JSON.");
  }
}

export function createApp(s, origin) {
  return createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    try {
      const path = new URL(req.url, origin).pathname;
      if (path.startsWith("/api/")) {
        if (
          !["GET", "HEAD"].includes(req.method) &&
          req.headers.origin !== origin
        )
          throw fail(403, "Request origin is not allowed.");
        if (path === "/api/auth" && req.method === "POST") {
          const { op, p = {} } = await message(req);
          if (!authOps.has(op))
            throw fail(404, "Unknown authentication action.");
          return json(res, 200, await auth(s, op, p, req, res, origin));
        }
        const user = await currentUser(s, req);
        if (!user) throw fail(401, "Sign in to continue.");
        if (path === "/api/workspace" && req.method === "POST") {
          const { op, p = {} } = await message(req);
          const result = await manage(s, op, p, user.id);
          if (["start", "test", "resume", "connect", "settings"].includes(op))
            s.wake();
          return json(res, 200, result);
        }
        if (path === "/api/files" && req.method === "POST") {
          let name;
          try {
            name = decodeURIComponent(req.headers["x-file-name"] || "");
          } catch {
            throw fail(400, "Invalid filename.");
          }
          if (
            !name ||
            name.length > 200 ||
            /[\\/\x00-\x1f\x7f]/.test(name) ||
            !allowedFiles.test(name)
          )
            throw fail(400, "Choose a supported file.");
          const data = await body(req, 5 * 1024 * 1024);
          if (!data.length) throw fail(400, "Choose a non-empty file.");
          return json(res, 201, { id: await s.storage.upload(name, data) });
        }
        const download = path.match(/^\/api\/files\/([a-f0-9-]{36})$/);
        if (download && req.method === "GET") {
          const opt = { fileId: download[1] },
            file = await s.storage.getFile(opt);
          const content = await s.storage.getFileDownload(opt);
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Disposition":
              "attachment; filename*=UTF-8''" +
              encodeURIComponent(file.name).replace(/'/g, "%27"),
            "Cache-Control": "no-store",
          });
          return res.end(content);
        }
        throw fail(404, "Route not found.");
      }
      await serveFrontend(req, res, path);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = error.public
        ? 400
        : error.code === "ENOENT"
          ? 404
          : Number.isInteger(error.code) &&
              error.code >= 400 &&
              error.code < 500
            ? error.code
            : 500;
      if (status === 500)
        console.error("Request failed", error.code || error.name);
      json(res, status, {
        error:
          status === 500
            ? "Request failed."
            : status === 404
              ? "Not found."
              : error.message,
      });
    }
  });
}
