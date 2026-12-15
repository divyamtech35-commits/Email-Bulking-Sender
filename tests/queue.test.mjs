import test from "node:test";
import assert from "node:assert/strict";
import { processJob, start, reconcile } from "../functions/queue.mjs";
import { quotaId, dayKey, hash } from "../functions/store.mjs";
import { validateRows } from "../functions/import.mjs";
import { clean, fill, draft } from "../functions/content.mjs";
import manager from "../functions/manager.mjs";
function fixture() {
  const map = new Map();
  let tail = Promise.resolve();
  let s = {
    async get(t, id) {
      return structuredClone(map.get(t + "/" + id) || null);
    },
    async list(t) {
      return [...map.entries()]
        .filter(([k]) => k.startsWith(t + "/"))
        .map(([, v]) => structuredClone(v));
    },
    async create(t, id, v) {
      assert.ok(!map.has(t + "/" + id));
      await s.update(t, id, v);
    },
    async update(t, id, v) {
      map.set(t + "/" + id, structuredClone({ ...v, id }));
    },
    async createMany(t, rows) {
      for (let r of rows) await s.create(t, r.id, r);
    },
    async atomic(fn) {
      let op = tail.then(() => fn("transaction"));
      tail = op.catch(() => {});
      return op;
    },
  };
  const r = {
      email: "client@example.com",
      name: "Client",
      fields: { company: "Business" },
    },
    c = {
      name: "Clients",
      subject: "Hello",
      html: "Hello {{name}}",
      attachments: [],
      recipientIds: ["r"],
      status: "Draft",
    };
  map.set("recipients/r", { ...r, id: "r" });
  map.set("campaigns/c", { ...c, id: "c" });
  map.set("private/sender", {
    email: "sender@example.com",
    token: "encrypted",
  });
  return s;
}
const id = hash("c|r");
const accepted = async () => async () => ({ data: { id: "gmail-id" } });
test("concurrent workers submit a single recipient once and reserve quota", async () => {
  let s = fixture(),
    calls = 0;
  await start(s, "c");
  let prepare = async () => async () => {
    calls++;
    return { data: { id: "msg" } };
  };
  await Promise.all([processJob(s, id, prepare), processJob(s, id, prepare)]);
  assert.equal(calls, 1);
  assert.equal((await s.get("jobs", id)).gmailId, "msg");
  assert.equal((await s.list("quota"))[0].used, 1);
  await reconcile(s, "c");
  assert.equal((await s.get("campaigns", "c")).status, "Completed");
});
test("timeout after dispatch becomes unknown and cannot retry", async () => {
  let s = fixture();
  await start(s, "c");
  await processJob(s, id, async () => async () => {
    throw Error("timeout");
  });
  assert.equal((await s.get("jobs", id)).status, "Unknown Delivery State");
  await processJob(s, id, accepted);
  assert.equal((await s.get("jobs", id)).attemptCount, 1);
});
test("pre-dispatch recovery retries, post-dispatch recovery stays unknown", async () => {
  for (let dispatch of [true, false]) {
    let s = fixture();
    await start(s, "c");
    let j = await s.get("jobs", id);
    await s.update("jobs", id, {
      ...j,
      dispatch,
      status: "Processing",
      lease: "2001-01-01T00:00:00Z",
    });
    await processJob(s, id, accepted);
    assert.equal(
      (await s.get("jobs", id)).status,
      dispatch ? "Unknown Delivery State" : "Retry Scheduled",
    );
  }
});
test("suppression and pause are checked after preparation", async () => {
  for (let condition of ["suppressed", "paused"]) {
    let s = fixture();
    await start(s, "c");
    await processJob(s, id, async () => {
      if (condition === "paused") {
        let c = await s.get("campaigns", "c");
        await s.update("campaigns", "c", { ...c, status: "Paused" });
      } else await s.create("suppression", hash("client@example.com"), {});
      return () => assert.fail("Unexpected submission");
    });
    assert.equal(
      (await s.get("jobs", id)).status,
      condition === "paused" ? "Pending" : "Skipped",
    );
    assert.equal((await s.list("quota")).length, 0);
  }
});
test("exhausted quota leaves job pending", async () => {
  let s = fixture();
  await start(s, "c");
  await s.create("quota", quotaId("sender@example.com", "Asia/Kolkata"), {
    used: 60,
  });
  await processJob(s, id, async () => () => assert.fail());
  assert.equal((await s.get("jobs", id)).status, "Pending");
});
test("429 backs off, permanent rejection fails and attempts are bounded", async () => {
  for (let [status, attempt, expected] of [
    [429, 0, "Retry Scheduled"],
    [400, 0, "Failed"],
    [429, 2, "Failed"],
  ]) {
    let s = fixture();
    await start(s, "c");
    let j = await s.get("jobs", id);
    await s.update("jobs", id, { ...j, attemptCount: attempt });
    await processJob(s, id, async () => async () => {
      throw { response: { status } };
    });
    assert.equal((await s.get("jobs", id)).status, expected);
  }
});
test("snapshot survives recipient changes and duplicate starts are rejected", async () => {
  let s = fixture();
  await start(s, "c");
  await s.update("recipients", "r", { name: "Changed" });
  assert.equal((await s.get("jobs", id)).recipient.name, "Client");
  await assert.rejects(start(s, "c"), /draft/i);
});
test("import excludes duplicates, invalid and suppressed addresses", () => {
  let r = validateRows(
    {
      headers: ["Name", "Email", "Company"],
      rows: [
        ["A", "A@example.com", "Acme"],
        ["A", "a@example.com"],
        ["B", "bad"],
        ["C", "blocked@example.com"],
      ],
    },
    { email: 1, name: 0, phone: -1 },
    [],
    ["blocked@example.com"],
  );
  assert.equal(r.valid.length, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(r.invalid.length, 1);
  assert.equal(r.suppressed, 1);
  assert.equal(r.valid[0].fields.company, "Acme");
});
test("sanitization and placeholder escaping", () => {
  assert.equal(
    fill("Hi {{name}}", { name: "<b>A</b>" }, true),
    "Hi &lt;b&gt;A&lt;/b&gt;",
  );
  assert.equal(
    clean('<p onclick="noop()">Hello</p><script>bad()</script>'),
    "<p>Hello</p>",
  );
  assert.throws(() => draft({ name: "Test", subject: "test\nheader" }));
});
test("quota rolls over at local midnight", () => {
  assert.equal(
    dayKey(new Date("2026-12-14T18:31:00Z"), "Asia/Kolkata"),
    "2026-12-15",
  );
});
test("manager requires Appwrite authentication", async () => {
  let r = await manager({
    req: { headers: {} },
    res: { json: (body, status) => ({ body, status }) },
    error: () => {},
  });
  assert.equal(r.status, 401);
});
