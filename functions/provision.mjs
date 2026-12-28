import { connectAppwrite } from "./models/appwrite-workspace.mjs";
import { check } from "./models/workspace.mjs";
import { passwordHash } from "./controllers/auth.mjs";
import { emailOk } from "./services/content.mjs";

const s = connectAppwrite();
await s.initialize();
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
check(emailOk(email), "Set ADMIN_EMAIL to a valid administrator email address.");
const credentials = await passwordHash(process.env.ADMIN_PASSWORD);
await s.atomic(async tx => {
  const existing = await s.get("users", "admin", tx);
  check(!existing || process.argv.includes("--reset-admin"),
    "Administrator already exists. Use --reset-admin to intentionally replace credentials.");
  await s[existing ? "update" : "create"]("users", "admin", {
    email, name: process.env.ADMIN_NAME || "Administrator", ...credentials
  }, tx);
});
console.log("Appwrite administrator is ready.");
