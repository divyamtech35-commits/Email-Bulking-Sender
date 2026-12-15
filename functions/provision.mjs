import {
  Client,
  TablesDB,
  Storage,
  Functions,
  Project,
  Users,
  Permission,
  Role,
} from "node-appwrite";
import { setTimeout as wait } from "node:timers/promises";
const env = process.env;
for (const k of [
  "APPWRITE_ENDPOINT",
  "APPWRITE_PROJECT_ID",
  "PROVISION_KEY",
  "ADMIN_ID",
])
  if (!env[k]) throw Error("Missing " + k);
const client = new Client()
  .setEndpoint(env.APPWRITE_ENDPOINT)
  .setProject(env.APPWRITE_PROJECT_ID)
  .setKey(env.PROVISION_KEY);
const users = new Users(client),
  table = new TablesDB(client),
  storage = new Storage(client),
  functions = new Functions(client);
await users.get({ userId: env.ADMIN_ID });
const accounts = await users.list();
if (accounts.total !== 1) throw Error("Use a dedicated single-admin project.");
await new Project(client).updateUserLimitPolicy({ total: 1 });
async function ensure(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.code !== 409) throw e;
  }
}
async function ready(fn) {
  for (let i = 0; i < 120; i++) {
    let v = await fn();
    if (v.status === "available") return;
    if (["failed", "stuck"].includes(v.status))
      throw Error("Schema operation failed for " + v.key);
    await wait(1000);
  }
  throw Error(
    "Schema operation still pending. Rerun after checking the console.",
  );
}
const databaseId = "mailflow";
await ensure(() => table.create({ databaseId, name: "MailFlow" }));
for (const tableId of [
  "campaigns",
  "jobs",
  "recipients",
  "templates",
  "suppression",
  "quota",
  "states",
  "private",
]) {
  let base = { databaseId, tableId };
  await ensure(() =>
    table.createTable({
      ...base,
      name: tableId,
      permissions: [],
      rowSecurity: false,
    }),
  );
  let t = await table.getTable(base);
  if (t.$permissions.length || t.rowSecurity)
    throw Error("Unexpected table permissions on " + tableId);
  for (let key of ["payload", "status", "parent", "due"]) {
    let p = { ...base, key, required: true };
    await ensure(() =>
      key === "payload"
        ? table.createMediumtextColumn(p)
        : key === "due"
          ? table.createDatetimeColumn(p)
          : table.createVarcharColumn({ ...p, size: 64 }),
    );
    await ready(() => table.getColumn({ ...base, key }));
  }
  for (let [key, columns] of [
    ["status_idx", ["status"]],
    ["parent_idx", ["parent"]],
    ["due_idx", ["due"]],
    ["status_due", ["status", "due"]],
  ]) {
    await ensure(() =>
      table.createIndex({ ...base, key, type: "key", columns }),
    );
    await ready(() => table.getIndex({ ...base, key }));
  }
  console.log("Ready:", tableId);
}
let role = Role.user(env.ADMIN_ID),
  permissions = [Permission.create(role), Permission.read(role)];
for (let [bucketId, allowedFileExtensions, maximumFileSize] of [
  ["imports", ["xlsx", "csv"], 2097152],
  ["attachments", ["pdf", "docx", "xlsx", "jpg", "jpeg", "png"], 5242880],
]) {
  await ensure(() =>
    storage.createBucket({
      bucketId,
      name: bucketId,
      permissions,
      fileSecurity: false,
      maximumFileSize,
      allowedFileExtensions,
      encryption: true,
      antivirus: true,
    }),
  );
  let b = await storage.getBucket({ bucketId });
  if (
    b.fileSecurity ||
    JSON.stringify([...b.$permissions].sort()) !==
      JSON.stringify([...permissions].sort())
  )
    throw Error("Unexpected bucket permissions on " + bucketId);
}
for (const [functionId, entrypoint] of [
  ["campaign-manager", "manager.mjs"],
  ["email-worker", "worker.mjs"],
]) {
  let opts = {
    functionId,
    name: functionId,
    runtime: "node-24",
    entrypoint,
    commands: "npm ci --omit=dev",
    execute: functionId === "campaign-manager" ? [role] : [],
    timeout: 300,
    logging: false,
    scopes: ["rows.read", "rows.write", "files.read"],
    ...(functionId === "email-worker" ? { interval: 1 } : {}),
  };
  await ensure(() => functions.create(opts));
  let f = await functions.get({ functionId });
  if (JSON.stringify(f.execute) !== JSON.stringify(opts.execute))
    throw Error("Unexpected execution permissions on " + functionId);
  console.log("Ready:", functionId);
}
console.log(
  "Configure function secrets and deploy the two entrypoints and Site as described in README.md.",
);
