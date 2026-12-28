import { isBrevoSender } from "../services/brevo.mjs";
import { Query, now } from "../models/workspace.mjs";
import { processJob, reconcile } from "../services/queue.mjs";
import { historyBatchSize, pruneEmailHistory } from "../services/history.mjs";

let nextHistoryCleanup = 0;
export async function runWorker(s, error = console.error) {
  let count = 0;
  const sender = await s.get("private", "sender");
  let jobs = await s.list("jobs", [
    Query.equal("status", ["Processing", "Pending", "Retry Scheduled"]),
    Query.lessThanEqual("due", now()),
    Query.orderAsc("due"),
  ]);
  for (let j of jobs) {
    if (count >= 8) break;
    let c = await s.get("campaigns", j.campaignId);
    if (
      j.status !== "Processing" &&
      (!isBrevoSender(sender) ||
        c?.sender !== sender.email ||
        !["Queued", "Scheduled", "Sending"].includes(c?.status))
    )
      continue;
    if (j.status === "Processing" && Date.parse(j.lease) > Date.now()) continue;
    try {
      await processJob(s, j.id);
      count++;
    } catch (e) {
      if (e.code !== 409) error("Queue operation failed for " + j.id);
    }
  }
  for (let c of await s.list("campaigns", [
    Query.equal("status", ["Queued", "Sending", "Scheduled"]),
  ])) {
    await reconcile(s, c.id).catch(() =>
      error("Reconciliation deferred for " + c.id),
    );
  }
  if (Date.now() >= nextHistoryCleanup) {
    try {
      const state = await s.get("private", "history_cleanup");
      if (state?.next > Date.now()) {
        nextHistoryCleanup = state.next;
      } else {
        const removed = await pruneEmailHistory(s);
        nextHistoryCleanup = removed === historyBatchSize ? 0 : Date.now() + 60 * 60 * 1000;
        if (nextHistoryCleanup) {
          await s.atomic(async tx => {
            const previous = await s.get("private", "history_cleanup", tx);
            await s[previous ? "update" : "create"]("private", "history_cleanup",
              { next: nextHistoryCleanup }, tx);
          });
        }
      }
    } catch (failure) {
      console.error("Email history cleanup failed: " + (failure.code || failure.name));
    }
  }
  return { processed: count };
}
