import test from "node:test";
import assert from "node:assert/strict";
import { appwriteStore, projectRecord, decodeRecord, locationFor } from "../functions/models/appwrite-workspace.mjs";

test("Appwrite projection preserves complete records and indexes queue fields", () => {
  const job = { id: "job1", campaignId: "campaign1", recipientId: "recipient1",
    email: "test@example.com", status: "Pending", scheduled: "2026-12-01T00:00:00.000Z",
    recipient: { name: "Test", fields: { company: "Example" } } };
  const row = projectRecord("jobs", job.id, job);
  assert.equal(row.campaign_id, job.campaignId);
  assert.equal(row.due_at, job.scheduled);
  assert.deepEqual(decodeRecord(row), job);
  assert.equal(locationFor("private", "sender").tableId, "sender_accounts");
  assert.equal(locationFor("auth_limits", "login").tableId, "workspace_state");
});

test("Appwrite transaction commits on success and rolls back on failure", async () => {
  const calls = [];
  const db = {
    async createTransaction() { return { $id: "tx" }; },
    async getRow() { return { lock_version: 2 }; },
    async updateRow(args) { calls.push(["lock", args.data.lock_version]); },
    async updateTransaction(args) { calls.push([args.commit ? "commit" : "rollback"]); }
  };
  const store = appwriteStore({ db, storage: {}, databaseId: "db", bucketId: "bucket" });
  assert.equal(await store.atomic(async () => 42), 42);
  await assert.rejects(store.atomic(async () => { throw Error("test failure"); }), /test failure/);
  assert.deepEqual(calls, [["lock", 3], ["commit"], ["lock", 3], ["rollback"]]);
});
