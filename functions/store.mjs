import { Client, TablesDB, Storage, Query, ID } from "node-appwrite";
import { createHash } from "node:crypto";
export { Query, ID };
export const hash = (s) =>
  createHash("sha256").update(s).digest("hex").slice(0, 36);
export const now = () => new Date().toISOString();
export function check(value, message) {
  if (!value) throw Object.assign(new Error(message), { public: true });
}
export function store(req) {
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(req.headers["x-appwrite-key"]);
  const db = new TablesDB(client),
    storage = new Storage(client),
    databaseId = "mailflow";
  const args = (tableId, rowId, transactionId) => ({
    databaseId,
    tableId,
    rowId,
    transactionId,
  });
  const decode = (r) => ({ ...JSON.parse(r.payload), id: r.$id });
  const encode = (v) => ({
    payload: JSON.stringify(v),
    status: v.status || "none",
    due: v.scheduled || "1970-01-01T00:00:00.000Z",
    parent: v.campaignId || "none",
  });
  const get = async (t, id, tx) => {
    try {
      return decode(await db.getRow(args(t, id, tx)));
    } catch (e) {
      if (e.code === 404) return null;
      throw e;
    }
  };
  const list = async (t, queries = [], transactionId) => {
    let out = [],
      cursor;
    do {
      let { rows } = await db.listRows({
        databaseId,
        tableId: t,
        transactionId,
        total: false,
        queries: [
          ...queries,
          Query.limit(100),
          ...(cursor ? [Query.cursorAfter(cursor)] : []),
        ],
      });
      out.push(...rows.map(decode));
      cursor = rows.length === 100 ? rows.at(-1).$id : null;
    } while (cursor);
    return out;
  };
  const create = (t, id, v, tx) =>
    db.createRow({ ...args(t, id, tx), data: encode(v), permissions: [] });
  const update = (t, id, v, tx) =>
    db.updateRow({ ...args(t, id, tx), data: encode(v) });
  const del = (t, id, tx) => db.deleteRow(args(t, id, tx));
  async function atomic(fn) {
    let { $id } = await db.createTransaction({ ttl: 60 });
    try {
      let result = await fn($id);
      await db.updateTransaction({ transactionId: $id, commit: true });
      return result;
    } catch (e) {
      await db
        .updateTransaction({ transactionId: $id, rollback: true })
        .catch(() => {});
      throw e;
    }
  }
  const createMany = (t, rows, transactionId) =>
    db.createRows({
      databaseId,
      tableId: t,
      transactionId,
      rows: rows.map((v) => ({ $id: v.id, ...encode(v) })),
    });
  const page = async (t, cursor) => {
    let limit = ["campaigns", "templates"].includes(t) ? 10 : 100;
    let { rows } = await db.listRows({
      databaseId,
      tableId: t,
      total: false,
      queries: [
        Query.orderAsc("$id"),
        Query.limit(limit),
        ...(cursor ? [Query.cursorAfter(cursor)] : []),
      ],
    });
    return {
      items: rows.map(decode),
      cursor: rows.length === limit ? rows.at(-1).$id : null,
    };
  };
  return { get, list, page, create, createMany, update, del, atomic, storage };
}
export const defaults = { limit: 60, timezone: "Asia/Kolkata", interval: 60 };
export const dayKey = (date, tz) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export const quotaId = (email, tz) =>
  hash(email + "|" + dayKey(new Date(), tz));
