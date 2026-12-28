import {
  hash,
  now,
  defaults,
  quotaId,
  dayKey,
  check,
  Query,
} from "../models/workspace.mjs";
import { prepare, isBrevoSender } from "./brevo.mjs";
const live = ["Queued", "Scheduled", "Sending"];
export const terminal = [
  "Sent",
  "Failed",
  "Skipped",
  "Cancelled",
  "Unknown Delivery State",
];
export async function start(s, id) {
  const scheduled = now();
  await s.atomic(async (tx) => {
    let c = await s.get("campaigns", id, tx),
      sender = await s.get("private", "sender", tx);
    check(c?.status === "Draft", "Only drafts can be started.");
    check(isBrevoSender(sender), "Connect Brevo first.");
    check(
      c.subject && c.html && c.recipientIds.length,
      "Add a subject, message and recipients.",
    );
    const recipients = await s.list(
      "recipients",
      [Query.equal("$id", c.recipientIds)],
      tx,
    );
    check(
      recipients.length === c.recipientIds.length,
      "A selected recipient is missing.",
    );
    const jobs = recipients.map((r) => {
      let rid = r.id,
        key = hash(id + "|" + rid);
      return {
        id: key,
        campaignId: id,
        recipientId: rid,
        email: r.email,
        recipient: r,
        status: "Pending",
        attemptCount: 0,
        maxAttempts: 3,
        scheduled,
        processing: null,
        lease: null,
        sent: null,
        messageId: null,
        idempotencyKey: key,
        errorCode: null,
        errorMessage: null,
        dispatch: false,
      };
    });
    await s.createMany("jobs", jobs, tx);
    await s.update(
      "campaigns",
      id,
      {
        ...c,
        sender: sender.email,
        scheduled,
        status: "Queued",
      },
      tx,
    );
  });
}
export async function reconcile(s, id) {
  await s.atomic(async (tx) => {
    let c = await s.get("campaigns", id, tx);
    if (!c || !live.includes(c.status)) return;
    let jobs = await s.list("jobs", [Query.equal("parent", id)], tx);
    const archived = c.historyTotals || {};
    const total = jobs.length + Object.values(archived).reduce((a, b) => a + b, 0);
    if (!total || jobs.some((j) => !terminal.includes(j.status))) return;
    const sent = jobs.filter((j) => j.status === "Sent").length + (archived.Sent || 0);
    await s.update(
      "campaigns",
      id,
      {
        ...c,
        status:
          sent === total
            ? "Completed"
            : sent
              ? "Partially Completed"
              : "Failed",
      },
      tx,
    );
  });
}
export async function processJob(s, id, prepareMessage = prepare) {
  let result = await s.atomic(async (tx) => {
    let j = await s.get("jobs", id, tx);
    if (!j) return;
    if (j.status === "Processing" && Date.parse(j.lease) <= Date.now()) {
      await s.update(
        "jobs",
        id,
        {
          ...j,
          status: j.dispatch
            ? "Unknown Delivery State"
            : (j.recoveries || 0) + 1 >= j.maxAttempts
              ? "Failed"
              : "Retry Scheduled",
          recoveries: (j.recoveries || 0) + 1,
          completedAt: j.dispatch || (j.recoveries || 0) + 1 >= j.maxAttempts ? now() : null,
          errorMessage: "Worker lease expired.",
          dispatch: false,
        },
        tx,
      );
      return;
    }
    if (
      !["Pending", "Retry Scheduled"].includes(j.status) ||
      Date.parse(j.scheduled) > Date.now()
    )
      return;
    let c = await s.get("campaigns", j.campaignId, tx);
    if (!c || !live.includes(c.status)) return;
    let sender = await s.get("private", "sender", tx);
    if (!isBrevoSender(sender) || sender.email !== c.sender) return;
    let cfg = (await s.get("private", "settings", tx)) || defaults,
      clock = await s.get("private", "clock", tx),
      quota = await s.get("quota", quotaId(sender.email, cfg.timezone), tx);
    if (clock?.next > Date.now() || (quota?.used || 0) >= cfg.limit) return;
    let lease = new Date(Date.now() + 180000).toISOString();
    await s.update(
      "jobs",
      id,
      { ...j, lease, status: "Processing", processing: now(), dispatch: false },
      tx,
    );
    return { j, c, sender, lease };
  });
  if (!result) return;
  const { j, c, sender, lease } = result;
  async function finish(status, extra = {}) {
    await s.atomic(async (tx) => {
      let cur = await s.get("jobs", id, tx);
      if (cur?.lease === lease && cur.status === "Processing")
        await s.update(
          "jobs",
          id,
          { ...cur, status, lease: null, completedAt: terminal.includes(status) ? now() : null, ...extra },
          tx,
        );
    });
  }
  let send;
  try {
    send = await prepareMessage(s, c, j.recipient, sender);
  } catch (e) {
    if (
      e.code === 429 ||
      e.code >= 500 ||
      ["ECONNRESET", "ETIMEDOUT", "ENOTFOUND"].includes(e.code)
    ) {
      let attempt = j.attemptCount + 1;
      await finish(attempt < j.maxAttempts ? "Retry Scheduled" : "Failed", {
        attemptCount: attempt,
        scheduled: new Date(Date.now() + 60000 * 2 ** attempt).toISOString(),
        errorCode: "preparation",
        errorMessage: "Temporary message preparation failure.",
      });
      return;
    }
    await finish("Failed", {
      errorMessage: e.public
        ? e.message
        : "Sender authorization or message preparation failed.",
      errorCode: "prepare",
    });
    return;
  }
  let go = await s.atomic(async (tx) => {
    let cur = await s.get("jobs", id, tx),
      campaign = await s.get("campaigns", c.id, tx);
    if (
      cur?.status !== "Processing" ||
      cur.lease !== lease ||
      Date.parse(lease) <= Date.now()
    )
      return false;
    const stop = async (status, scheduled = now()) => {
      await s.update(
        "jobs",
        id,
        { ...cur, status, scheduled, lease: null, completedAt: terminal.includes(status) ? now() : null },
        tx,
      );
      return false;
    };
    if (campaign.status === "Cancelled") return stop("Cancelled");
    if (!live.includes(campaign.status)) return stop("Pending");
    let currentSender = await s.get("private", "sender", tx);
    if (!isBrevoSender(currentSender) || currentSender.token !== sender.token)
      return stop("Pending");
    let cfg = (await s.get("private", "settings", tx)) || defaults,
      qid = quotaId(sender.email, cfg.timezone),
      q = await s.get("quota", qid, tx),
      clock = await s.get("private", "clock", tx);
    if ((q?.used || 0) >= cfg.limit || clock?.next > Date.now())
      return stop(
        "Pending",
        new Date(Math.max(Date.now() + 60000, clock?.next || 0)).toISOString(),
      );
    await s[q ? "update" : "create"](
      "quota",
      qid,
      { senderId: sender.email, dateKey: dayKey(new Date(), cfg.timezone), used: (q?.used || 0) + 1 },
      tx,
    );
    await s[clock ? "update" : "create"](
      "private",
      "clock",
      { next: Date.now() + cfg.interval * 1000 },
      tx,
    );
    await s.update("campaigns", c.id, { ...campaign, status: "Sending" }, tx);
    await s.update(
      "jobs",
      id,
      { ...cur, dispatch: true, attemptCount: cur.attemptCount + 1 },
      tx,
    );
    return true;
  });
  if (!go) return;
  let response;
  try {
    response = await send();
  } catch (e) {
    const status = e.responseCode;
    const temporary = status === 429;
    if ([401, 403].includes(status)) {
      await s.atomic(async tx => {
        const current = await s.get("private", "sender", tx);
        if (current?.token === sender.token)
          await s.update("private", "sender", { ...current, revoked: true }, tx);
      });
      await finish("Pending", {
        errorCode: "brevo-auth",
        errorMessage: "Brevo rejected the API credentials. Reconnect Brevo to resume.",
        attemptCount: j.attemptCount,
        dispatch: false,
      });
      return;
    }
    const refused = status >= 400 && status < 500 && status !== 408;
    const state = temporary && j.attemptCount + 1 < j.maxAttempts
      ? "Retry Scheduled"
      : refused ? "Failed" : "Unknown Delivery State";
    await finish(state, {
      errorCode: String(status || "transport"),
      errorMessage:
        state === "Unknown Delivery State"
          ? "Brevo acceptance could not be confirmed."
          : temporary
            ? "Brevo temporarily rejected this submission."
            : "Brevo rejected this submission.",
      scheduled:
        state === "Retry Scheduled"
          ? new Date(
              Date.now() + 60000 * 2 ** (j.attemptCount + 1),
            ).toISOString()
          : now(),
    });
    return;
  }
  await finish("Sent", {
    sent: now(),
    messageId: response.messageId,
    errorCode: null,
    errorMessage: null,
  });
}
