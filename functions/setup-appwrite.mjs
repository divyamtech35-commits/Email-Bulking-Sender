import { Client, TablesDB, Storage } from "node-appwrite";
import { setTimeout as delay } from "node:timers/promises";

const { APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY } = process.env;
for (const key of ["APPWRITE_ENDPOINT", "APPWRITE_PROJECT_ID", "APPWRITE_API_KEY"]) {
  if (!process.env[key]) throw new Error(`Missing ${key}. Load .env.appwrite first.`);
}
const databaseId = process.env.APPWRITE_DATABASE_ID || "mailflow";
const bucketId = process.env.APPWRITE_BUCKET_ID || "mailflow_attachments";
const client = new Client().setEndpoint(APPWRITE_ENDPOINT)
  .setProject(APPWRITE_PROJECT_ID).setKey(APPWRITE_API_KEY);
const db = new TablesDB(client);
const storage = new Storage(client);

// Field definitions use v = varchar, t = text, l = long text, i = integer,
// b = boolean, d = datetime, e = email. JSON fields contain serialized JSON.
const v = (key, size = 255, required = false) => ({ key, type: "v", size, required });
const f = (key, type, required = false) => ({ key, type, required });
const schema = {
  recipients: [
    v("name"), f("email", "e", true), v("phone", 32), f("fields_json", "t")
  ],
  campaigns: [
    v("name", 255, true), v("subject"), f("html", "l"), v("sender_name"),
    f("reply_to", "e"), v("status", 32, true), f("recipient_ids_json", "l"),
    f("attachments_json", "t"), f("archived", "b"), f("created_at", "d"),
    f("history_totals_json", "t"), f("snapshot_json", "l")
  ],
  templates: [
    v("name", 255, true), v("subject"), f("html", "l"), v("sender_name"),
    f("reply_to", "e"), f("attachments_json", "t")
  ],
  email_jobs: [
    v("campaign_id", 128, true), v("recipient_id", 128, true),
    f("email", "e", true), v("status", 32, true), f("attempt_count", "i"),
    f("max_attempts", "i"), f("due_at", "d"), f("processing_at", "d"),
    f("lease_until", "d"), f("sent_at", "d"), f("completed_at", "d"),
    v("idempotency_key", 128, true), v("message_id"), v("error_code", 64),
    f("error_message", "t"), f("recipient_json", "t"), f("dispatch_started", "b")
  ],
  settings: [
    v("timezone", 64, true), f("daily_limit", "i"), f("interval_seconds", "i")
  ],
  daily_quotas: [
    v("sender_id", 128, true), v("date_key", 10, true), f("count", "i")
  ],
  sender_accounts: [
    f("email", "e", true), f("credentials_ciphertext", "l"),
    f("revoked", "b")
  ],
  users: [f("email", "e", true), v("name"), f("password_hash", "t")],
  sessions: [v("user_id", 128, true), f("expires_at", "d", true)],
  workspace_state: [f("lock_version", "i")]
};
const indexes = {
  recipients: [{ key: "email_unique", type: "unique", columns: ["email"] }],
  campaigns: [{ key: "status_index", type: "key", columns: ["status"] }],
  email_jobs: [
    { key: "status_due", type: "key", columns: ["status", "due_at"] },
    { key: "campaign_index", type: "key", columns: ["campaign_id"] },
    { key: "status_completed", type: "key", columns: ["status", "completed_at"] },
    { key: "job_unique", type: "unique", columns: ["idempotency_key"] }
  ],
  daily_quotas: [{ key: "sender_day", type: "unique", columns: ["sender_id", "date_key"] }],
  users: [{ key: "email_unique", type: "unique", columns: ["email"] }]
};

async function ensure(label, get, create) {
  try {
    const value = await get();
    console.log("Exists:", label);
    return value;
  } catch (error) {
    if (error.code !== 404) throw error;
  }
  const value = await create();
  console.log("Created:", label);
  return value;
}
async function ready(label, get) {
  for (let i = 0; i < 120; i++) {
    const item = await get();
    if (item.status === "available" || !item.status) return;
    if (["failed", "stuck", "deleting"].includes(item.status)) {
      throw new Error(`${label} is ${item.status}: ${item.error || ""}`);
    }
    await delay(1000);
  }
  throw new Error(`Timed out waiting for ${label}. Run the script again later.`);
}
async function createColumn(tableId, column) {
  const { key, type, required = false, size } = column;
  const args = { databaseId, tableId, key, required };
  const method = { v: "createVarcharColumn", t: "createTextColumn",
    l: "createLongtextColumn", i: "createIntegerColumn",
    b: "createBooleanColumn", d: "createDatetimeColumn", e: "createEmailColumn" }[type];
  return db[method](type === "v" ? { ...args, size } : args);
}
async function main() {
  await ensure(databaseId, () => db.get({ databaseId }),
    () => db.create({ databaseId, name: "MailFlow" }));
  for (const [tableId, columns] of Object.entries(schema)) {
    columns.push(f("payload_json", "l"));
    await ensure(tableId, () => db.getTable({ databaseId, tableId }),
      () => db.createTable({ databaseId, tableId, name: tableId }));
    for (const column of columns) {
      const args = { databaseId, tableId, key: column.key };
      await ensure(tableId + "." + column.key, () => db.getColumn(args),
        () => createColumn(tableId, column));
      await ready(tableId + "." + column.key, () => db.getColumn(args));
    }
    for (const index of indexes[tableId] || []) {
      const args = { databaseId, tableId, key: index.key };
      await ensure(tableId + "." + index.key, () => db.getIndex(args),
        () => db.createIndex({ databaseId, tableId, ...index }));
      await ready(tableId + "." + index.key, () => db.getIndex(args));
    }
  }
  await ensure(bucketId, () => storage.getBucket({ bucketId }),
    () => storage.createBucket({
      bucketId, name: "MailFlow Attachments", maximumFileSize: 5 * 1024 * 1024,
      allowedFileExtensions: ["pdf", "docx", "xlsx", "jpg", "jpeg", "png", "csv"]
    }));
  console.log("MailFlow Appwrite resources are ready.");
}
main().catch(error => {
  console.error("Setup failed:", error.code || "", error.message);
  process.exitCode = 1;
});
