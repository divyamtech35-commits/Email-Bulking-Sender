import { createHash, randomUUID } from "node:crypto";
export const ID = { unique: randomUUID };
export const hash = (s) =>
  createHash("sha256").update(s).digest("hex").slice(0, 36);
export const now = () => new Date().toISOString();
export function check(value, message) {
  if (!value) throw Object.assign(new Error(message), { public: true });
}
export const defaults = { limit: 60, timezone: "Asia/Kolkata", interval: 60 };
export const dayKey = (date, timeZone) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export const quotaId = (email, tz) =>
  hash(email + "|" + dayKey(new Date(), tz));

const columns = { $id: "id", status: "status", parent: "parent", due: "due" };
export const Query = {
  equal: (field, value) => ({ field, operator: "IN", values: [value].flat() }),
  lessThanEqual: (field, value) => ({ field, operator: "<=", values: [value] }),
  orderAsc: (field) => ({ field }),
};
export function store(pool, wake = () => {}) {
  async function rows(sql, params, tx) {
    const [result] = await (tx || pool).execute(sql, params);
    return result;
  }
  const json = (value) =>
    typeof value === "string" ? JSON.parse(value) : value;
  const decode = ({ payload, id }) => ({ ...json(payload), id });
  const values = (v) => [
    JSON.stringify(v),
    v.status || "",
    v.completedAt || v.scheduled || "",
    v.campaignId || "",
  ];
  const get = async (type, id, tx) => {
    const [row] = await rows(
      "SELECT id,payload FROM records WHERE kind=? AND id=?",
      [type, id],
      tx,
    );
    return row ? decode(row) : null;
  };
  const list = async (type, queries = [], tx) => {
    const where = ["kind=?"],
      params = [type];
    let order = "id";
    for (const query of queries) {
      const column = columns[query.field];
      if (!column) throw Error("Invalid query column");
      if (!query.operator) {
        order = column;
        continue;
      }
      if (query.operator === "IN") {
        if (!query.values.length) return [];
        where.push(
          column + " IN (" + query.values.map(() => "?").join(",") + ")",
        );
      } else where.push(column + " <= ?");
      params.push(...query.values);
    }
    return (
      await rows(
        "SELECT id,payload FROM records WHERE " +
          where.join(" AND ") +
          " ORDER BY " +
          order +
          ",id",
        params,
        tx,
      )
    ).map(decode);
  };
  async function create(type, id, v, tx) {
    try {
      await rows(
        "INSERT INTO records(kind,id,payload,status,due,parent) VALUES(?,?,?,?,?,?)",
        [type, id, ...values(v)],
        tx,
      );
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") error.code = 409;
      throw error;
    }
  }
  const update = (type, id, v, tx) =>
    rows(
      "UPDATE records SET payload=?,status=?,due=?,parent=? WHERE kind=? AND id=?",
      [...values(v), type, id],
      tx,
    );
  const del = (type, id, tx) =>
    rows("DELETE FROM records WHERE kind=? AND id=?", [type, id], tx);
  async function expiredJobs(statuses, cutoff, limit, tx) {
    // Older jobs have no completion timestamp. Use their latest recorded event.
    return (await rows(
      `SELECT id,payload FROM records
       WHERE kind='jobs' AND status IN (${statuses.map(() => "?").join(",")})
         AND due <> '' AND due <= ?
         AND COALESCE(CAST(NULLIF(payload->>'$.completedAt','null') AS BINARY),
           GREATEST(CAST(due AS BINARY),
             CAST(COALESCE(NULLIF(payload->>'$.sent','null'),'') AS BINARY),
             CAST(COALESCE(NULLIF(payload->>'$.processing','null'),'') AS BINARY))) <= CAST(? AS BINARY)
       ORDER BY due,id LIMIT ?`,
      [...statuses, cutoff, cutoff, limit],
      tx,
    )).map(decode);
  }
  async function atomic(fn) {
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      // Serializes short queue and session state changes across server processes.
      await db.execute("SELECT id FROM transaction_lock WHERE id=1 FOR UPDATE");
      const result = await fn(db);
      await db.commit();
      return result;
    } catch (error) {
      await db.rollback();
      throw error;
    } finally {
      db.release();
    }
  }
  async function createMany(type, batch, tx) {
    if (!tx) return atomic((db) => createMany(type, batch, db));
    for (const row of batch) await create(type, row.id, row, tx);
  }
  async function page(type, cursor) {
    const limit = ["campaigns", "templates"].includes(type) ? 10 : 100;
    const items = (
      await rows(
        "SELECT id,payload FROM records WHERE kind=? AND id>? ORDER BY id LIMIT " +
          limit,
        [type, cursor || ""],
      )
    ).map(decode);
    return { items, cursor: items.length === limit ? items.at(-1).id : null };
  }
  async function file(id, includeContent = false) {
    const [item] = await rows(
      "SELECT name,size AS sizeOriginal" +
        (includeContent ? ",content" : "") +
        " FROM files WHERE id=?",
      [id],
    );
    if (!item) throw Object.assign(new Error("File not found."), { code: 404 });
    return item;
  }
  const storage = {
    getFile: ({ fileId }) => file(fileId),
    getFileDownload: async ({ fileId }) => (await file(fileId, true)).content,
    async upload(name, content) {
      const id = randomUUID();
      await rows("INSERT INTO files(id,name,size,content) VALUES(?,?,?,?)", [
        id,
        name,
        content.length,
        content,
      ]);
      return id;
    },
  };
  return {
    get,
    list,
    page,
    create,
    createMany,
    update,
    del,
    expiredJobs,
    atomic,
    storage,
    wake,
  };
}
