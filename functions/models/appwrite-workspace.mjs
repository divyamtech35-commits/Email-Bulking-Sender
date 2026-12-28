import { InputFile } from "node-appwrite/file";
import { Client, TablesDB, Storage, Query as AQ } from "node-appwrite";
import { randomUUID } from "node:crypto";
import { hash } from "./workspace.mjs";

const tables = {
  recipients: "recipients", campaigns: "campaigns", templates: "templates",
  jobs: "email_jobs", users: "users", sessions: "sessions", quota: "daily_quotas"
};
const date = value => value == null || value === "" ? undefined : new Date(value).toISOString();
const defined = obj => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
export function locationFor(type, id) {
  if (tables[type]) return { tableId: tables[type], rowId: id };
  if (type === "private" && id === "settings") return { tableId: "settings", rowId: "settings" };
  if (type === "private" && id === "sender") return { tableId: "sender_accounts", rowId: "sender" };
  if (["private", "auth_limits", "resets"].includes(type))
    return { tableId: "workspace_state", rowId: hash(type + "|" + id) };
  throw Error("Unknown record type: " + type);
}
export function projectRecord(type, id, value) {
  const payload_json = JSON.stringify({ type, id, value });
  let fields = {};
  if (type === "recipients") fields = { email: value.email, name: value.name, phone: value.phone };
  if (type === "campaigns" || type === "templates") fields = {
    name: value.name, subject: value.subject?.slice(0, 255), status: type === "campaigns" ? value.status : undefined,
    archived: type === "campaigns" ? !!value.archived : undefined,
    created_at: type === "campaigns" ? date(value.created) : undefined
  };
  if (type === "jobs") fields = {
    campaign_id: value.campaignId, recipient_id: value.recipientId, email: value.email,
    status: value.status, due_at: date(value.scheduled), processing_at: date(value.processing),
    lease_until: date(value.lease), sent_at: date(value.sent),
    completed_at: date(value.completedAt || (["Sent", "Failed", "Skipped", "Cancelled"].includes(value.status)
      ? value.sent || value.processing || value.scheduled : null)),
    idempotency_key: value.idempotencyKey || id, attempt_count: value.attemptCount || 0,
    max_attempts: value.maxAttempts || 3
  };
  if (type === "users") fields = { email: value.email, name: value.name };
  if (type === "sessions") fields = { user_id: "admin", expires_at: date(value.expires) };
  if (type === "quota") fields = {
    sender_id: value.senderId || "legacy_" + id, date_key: value.dateKey || "legacy",
    count: value.used || 0
  };
  if (type === "private" && id === "settings") fields = {
    timezone: value.timezone || "Asia/Kolkata", daily_limit: value.limit, interval_seconds: value.interval
  };
  if (type === "private" && id === "sender") fields = {
    email: value.email, revoked: !!value.revoked
  };
  return defined({ ...fields, payload_json });
}
export function decodeRecord(row) {
  if (!row?.payload_json) return null;
  const { id, value } = JSON.parse(row.payload_json);
  return { ...value, id };
}
export function appwriteStore({ db, storage, databaseId, bucketId, wake = () => {} }) {
  const base = { databaseId };
  const args = (type, id, tx) => ({ ...base, ...locationFor(type, id), ...(tx ? { transactionId: tx.id } : {}) });
  const count = tx => {
    if (tx && ++tx.operations > 100) throw Error("Appwrite transaction exceeds 100 operations.");
  };
  async function get(type, id, tx) {
    if (!id) return null;
    try { return decodeRecord(await db.getRow(args(type, id, tx))); }
    catch (e) { if (e.code === 404) return null; throw e; }
  }
  async function create(type, id, value, tx) {
    count(tx);
    return db.createRow({ ...args(type, id, tx), data: projectRecord(type, id, value) });
  }
  async function update(type, id, value, tx) {
    count(tx);
    return db.updateRow({ ...args(type, id, tx), data: projectRecord(type, id, value) });
  }
  async function del(type, id, tx) {
    count(tx);
    return db.deleteRow(args(type, id, tx));
  }
  function tableFor(type) {
    if (!tables[type]) throw Error("Listing this record type is unsupported.");
    return tables[type];
  }
  const col = (type, key) => {
    if (key === "$id") return "$id";
    if (key === "status") return "status";
    if (key === "parent" && type === "jobs") return "campaign_id";
    if (key === "due" && type === "jobs") return "due_at";
    throw Error("Unsupported query: " + key);
  };
  async function fetchRows(type, queries, tx) {
    const all = [];
    let cursor;
    do {
      const q = [...queries, AQ.limit(100)];
      if (cursor) q.push(AQ.cursorAfter(cursor));
      const result = await db.listRows({ ...base, tableId: tableFor(type), queries: q,
        total: false, ...(tx ? { transactionId: tx.id } : {}) });
      all.push(...result.rows);
      cursor = result.rows.length === 100 ? result.rows.at(-1).$id : null;
    } while (cursor);
    return all;
  }
  async function list(type, queries = [], tx) {
    const q = [];
    let ordered = false;
    for (const query of queries) {
      const column = col(type, query.field);
      if (!query.operator) { q.push(AQ.orderAsc(column)); ordered = true; }
      else if (query.operator === "IN") {
        if (!query.values.length) return [];
        q.push(AQ.equal(column, query.values));
      } else if (query.operator === "<=") q.push(AQ.lessThanEqual(column, query.values[0]));
      else throw Error("Unsupported query operator");
    }
    if (!ordered) q.push(AQ.orderAsc("$id"));
    return (await fetchRows(type, q, tx)).map(decodeRecord);
  }
  async function page(type, cursor) {
    const limit = ["campaigns", "templates"].includes(type) ? 10 : 100;
    const q = [AQ.orderAsc("$id"), AQ.limit(limit)];
    if (cursor) q.push(AQ.cursorAfter(cursor));
    const result = await db.listRows({ ...base, tableId: tableFor(type), queries: q, total: false });
    return { items: result.rows.map(decodeRecord),
      cursor: result.rows.length === limit ? result.rows.at(-1).$id : null };
  }
  async function expiredJobs(statuses, cutoff, limit, tx) {
    if (!statuses.length) return [];
    const result = await db.listRows({ ...base, tableId: "email_jobs", total: false,
      queries: [AQ.equal("status", statuses), AQ.lessThanEqual("completed_at", cutoff),
        AQ.orderAsc("completed_at"), AQ.limit(limit)], ...(tx ? { transactionId: tx.id } : {}) });
    return result.rows.map(decodeRecord);
  }
  async function initialize() {
    try { await db.getRow({ ...base, tableId: "workspace_state", rowId: "lock" }); }
    catch (e) {
      if (e.code !== 404) throw e;
      try { await db.createRow({ ...base, tableId: "workspace_state", rowId: "lock",
        data: { lock_version: 0 } }); }
      catch (conflict) { if (conflict.code !== 409) throw conflict; }
    }
  }
  async function atomic(fn) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const transaction = await db.createTransaction({ ttl: 300 });
      const tx = { id: transaction.$id, operations: 0 };
      try {
        const lock = { ...base, tableId: "workspace_state", rowId: "lock", transactionId: tx.id };
        const previous = await db.getRow(lock);
        count(tx);
        await db.updateRow({ ...lock, data: { lock_version: (previous.lock_version || 0) + 1 } });
        const result = await fn(tx);
        await db.updateTransaction({ transactionId: tx.id, commit: true });
        return result;
      } catch (e) {
        await db.updateTransaction({ transactionId: tx.id, rollback: true }).catch(() => {});
        if (e.code === 409 && attempt < 3) continue;
        throw e;
      }
    }
  }
  async function createMany(type, batch, tx) {
    if (!tx) return atomic(t => createMany(type, batch, t));
    if (!batch.length) return;
    if (batch.length > 100) throw Error("Appwrite batch exceeds 100 rows.");
    for (const row of batch) count(tx);
    await db.createRows({ ...base, tableId: tableFor(type), transactionId: tx.id,
      rows: batch.map(row => ({ $id: row.id, ...projectRecord(type, row.id, row) })) });
  }
  const fileArgs = fileId => ({ bucketId, fileId });
  const files = {
    async getFile({ fileId }) { return storage.getFile(fileArgs(fileId)); },
    async getFileDownload({ fileId }) { return storage.getFileDownload(fileArgs(fileId)); },
    async upload(name, content, fileId = randomUUID()) {
      const file = await storage.createFile({ bucketId, fileId, file: InputFile.fromBuffer(content, name) });
      return file.$id;
    }
  };
  return { initialize, get, list, page, create, update, del, atomic, createMany, expiredJobs,
    storage: files, wake };
}
export function connectAppwrite(wake) {
  const { APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY,
    APPWRITE_DATABASE_ID = "mailflow", APPWRITE_BUCKET_ID = "mailflow_attachments" } = process.env;
  for (const key of ["APPWRITE_ENDPOINT", "APPWRITE_PROJECT_ID", "APPWRITE_API_KEY"])
    if (!process.env[key]) throw Error("Missing " + key);
  const client = new Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID).setKey(APPWRITE_API_KEY);
  return appwriteStore({ db: new TablesDB(client), storage: new Storage(client),
    databaseId: APPWRITE_DATABASE_ID, bucketId: APPWRITE_BUCKET_ID, wake });
}
