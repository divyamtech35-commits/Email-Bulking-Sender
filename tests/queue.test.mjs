import test from "node:test";
import assert from "node:assert/strict";
import { processJob, start, reconcile } from "../functions/services/queue.mjs";
import { pruneEmailHistory } from "../functions/services/history.mjs";
import { quotaId, dayKey, hash } from "../functions/models/workspace.mjs";
import { validateRows } from "../functions/services/import.mjs";
import { clean, fill, draft } from "../functions/services/content.mjs";
import { createApp } from "../functions/server.mjs";
import { manage } from "../functions/controllers/workspace.mjs";
import { once } from "node:events";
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
    async del(t, id) {
      map.delete(t + "/" + id);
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
    transport: "brevo-api",
    token: "encrypted",
  });
  return s;
}
const id = hash("c|r");
test("adding one recipient validates consent and prevents duplicate addresses", async () => {
  const recipients = new Map();
  const s = {
    async create(table, id, recipient) {
      assert.equal(table, "recipients");
      if (recipients.has(id)) throw Object.assign(new Error("Duplicate"), { code: 409 });
      recipients.set(id, recipient);
    },
  };
  const input = { email: " New@Example.com ", name: " New ", phone: "", basis: true };
  await assert.rejects(manage(s, "add-recipient", { ...input, basis: false }, "admin"), /basis/i);
  await assert.rejects(manage(s, "add-recipient", { ...input, email: "invalid" }, "admin"), /valid email/i);
  const result = await manage(s, "add-recipient", input, "admin");
  assert.equal(result.id, hash("new@example.com"));
  assert.equal(recipients.get(result.id).name, "New");
  await assert.rejects(manage(s, "add-recipient", { ...input, email: "new@example.com" }, "admin"), /already/i);
});
test("recipient edits and deletion update draft references and preserve queued snapshots", async () => {
  const s = fixture();
  await s.create("templates", "template", { recipientIds: ["r"] });
  await s.create("jobs", "queued", { recipientId: "r", email: "client@example.com" });
  const input = { id: "r", email: "new@example.com", name: "Updated", phone: "123" };
  await assert.rejects(manage(s, "edit-recipient", input, "admin"), /basis/i);
  const { id: newId } = await manage(s, "edit-recipient", { ...input, basis: true }, "admin");
  assert.equal(await s.get("recipients", "r"), null);
  assert.deepEqual((await s.get("recipients", newId)).fields, { company: "Business" });
  assert.deepEqual((await s.get("campaigns", "c")).recipientIds, [newId]);
  assert.deepEqual((await s.get("templates", "template")).recipientIds, [newId]);
  await manage(s, "delete-recipient", { id: newId }, "admin");
  assert.equal(await s.get("recipients", newId), null);
  assert.deepEqual((await s.get("campaigns", "c")).recipientIds, []);
  assert.deepEqual((await s.get("templates", "template")).recipientIds, []);
  assert.equal((await s.get("jobs", "queued")).email, "client@example.com");
});
test("campaign deletion requires inactive status and preserves delivery history", async () => {
  const s = fixture();
  await start(s, "c");
  await assert.rejects(manage(s, "delete-campaign", { id: "c" }, "admin"), /cancel/i);
  const campaign = await s.get("campaigns", "c");
  await s.update("campaigns", "c", { ...campaign, status: "Cancelled" });
  const job = await s.get("jobs", id);
  await s.update("jobs", id, { ...job, status: "Processing" });
  await assert.rejects(manage(s, "delete-campaign", { id: "c" }, "admin"), /finish/i);
  await s.update("jobs", id, { ...job, status: "Sent" });
  await manage(s, "delete-campaign", { id: "c" }, "admin");
  assert.equal(await s.get("campaigns", "c"), null);
  assert.equal((await s.get("jobs", id)).campaignName, campaign.name);
  assert.equal((await s.get("jobs", id)).status, "Sent");
});
test("45-day retention removes completed jobs once and preserves campaign outcomes", async () => {
  const s = fixture();
  await start(s, "c");
  const old = "2026-01-01T00:00:00.000Z";
  await s.update("jobs", id, {
    ...(await s.get("jobs", id)), status: "Sent", completedAt: old,
  });
  await s.create("jobs", "unknown", { campaignId: "c", status: "Unknown Delivery State", completedAt: old });
  await s.create("jobs", "pending", { campaignId: "c", status: "Pending", scheduled: old });
  await s.create("jobs", "recent", { campaignId: "c", status: "Sent", completedAt: "2026-02-17T00:00:00.000Z" });
  s.expiredJobs = async (statuses, cutoff, limit) =>
    (await s.list("jobs")).filter((job) =>
      statuses.includes(job.status) && job.completedAt <= cutoff,
    ).slice(0, limit);

  const date = new Date("2026-02-16T00:00:00.000Z");
  assert.equal(await pruneEmailHistory(s, date), 1);
  assert.equal(await pruneEmailHistory(s, date), 0);
  assert.deepEqual((await s.get("campaigns", "c")).historyTotals, { Sent: 1 });
  assert.deepEqual((await s.list("jobs")).map(job => job.id), ["unknown", "pending", "recent"]);

  await s.del("jobs", "pending");
  await s.del("jobs", "recent");
  await reconcile(s, "c");
  assert.equal((await s.get("campaigns", "c")).status, "Partially Completed");
});
const accepted = async () => async () => ({ messageId: "brevo-id" });
test("concurrent workers submit a single recipient once and reserve quota", async () => {
  let s = fixture(),
    calls = 0;
  await start(s, "c");
  let prepare = async () => async () => {
    calls++;
    return { messageId: "msg" };
  };
  await Promise.all([processJob(s, id, prepare), processJob(s, id, prepare)]);
  assert.equal(calls, 1);
  assert.equal((await s.get("jobs", id)).messageId, "msg");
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
test("a pause after preparation prevents dispatch", async () => {
  const s = fixture();
  await start(s, "c");
  await processJob(s, id, async () => {
    const campaign = await s.get("campaigns", "c");
    await s.update("campaigns", "c", { ...campaign, status: "Paused" });
    return () => assert.fail("Unexpected submission");
  });
  assert.equal((await s.get("jobs", id)).status, "Pending");
  assert.equal((await s.list("quota")).length, 0);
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
test("Brevo 429 backs off, permanent rejection fails and attempts are bounded", async () => {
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
      throw { responseCode: status };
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
test("import excludes duplicate and invalid addresses", () => {
  let r = validateRows(
    {
      headers: ["Name", "Email", "Company"],
      rows: [
        ["A", "A@example.com", "Acme"],
        ["A", "a@example.com"],
        ["B", "bad"],
      ],
    },
    { email: 1, name: 0, phone: -1 },
    [],
  );
  assert.equal(r.valid.length, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(r.invalid.length, 1);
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
test("the HTTP workspace requires authentication and rejects a foreign origin", async () => {
  const origin = "http://localhost:5173",
    app = createApp({}, origin);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  try {
    const url = "http://127.0.0.1:" + app.address().port + "/api/workspace";
    assert.equal(
      (await fetch(url, { method: "POST", headers: { origin } })).status,
      401,
    );
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { origin: "https://example.com" },
        })
      ).status,
      403,
    );
  } finally {
    await new Promise((resolve) => app.close(resolve));
  }
});
