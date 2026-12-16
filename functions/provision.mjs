import { connectDatabase } from "./db/connection.mjs";
import { readFile } from "node:fs/promises";
import { store, check } from "./models/workspace.mjs";
import { passwordHash } from "./controllers/auth.mjs";
import { emailOk } from "./services/content.mjs";
const pool = connectDatabase();
try {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  check(
    emailOk(email),
    "Set ADMIN_EMAIL to a valid administrator email address.",
  );
  const credentials = await passwordHash(process.env.ADMIN_PASSWORD);
  const schema = (
    await readFile(new URL("./db/schema.sql", import.meta.url), "utf8")
  )
    .split(";")
    .map((v) => v.trim())
    .filter(Boolean);
  for (const statement of schema) await pool.query(statement);
  const s = store(pool);
  await s.atomic(async (tx) => {
    const existing = await s.get("users", "admin", tx);
    check(
      !existing || process.argv.includes("--reset-admin"),
      "Administrator already exists. Use --reset-admin to intentionally replace credentials.",
    );
    await s[existing ? "update" : "create"](
      "users",
      "admin",
      {
        email,
        name: process.env.ADMIN_NAME || "Administrator",
        ...credentials,
      },
      tx,
    );
  });
  console.log("MySQL schema and MailFlow administrator are ready.");
} finally {
  await pool.end();
}
