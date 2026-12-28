import {
  hash,
  defaults,
  quotaId,
  now,
  ID,
  check,
  Query,
} from "../models/workspace.mjs";
import { draft, emailOk } from "../services/content.mjs";
import { start } from "../services/queue.mjs";
import { connect, disconnect, isBrevoSender } from "../services/brevo.mjs";
import { readSheet, validateRows } from "../services/import.mjs";

const inactiveCampaignStatuses = [
  "Draft", "Completed", "Partially Completed", "Failed", "Cancelled",
];

async function updateRecipientReferences(s, previousId, nextId, tx) {
  const [drafts, templates] = await Promise.all([
    s.list("campaigns", [Query.equal("status", "Draft")], tx),
    s.list("templates", [], tx),
  ]);
  for (const [table, records] of [["campaigns", drafts], ["templates", templates]]) {
    for (const record of records) {
      if (!record.recipientIds.includes(previousId)) continue;
      const recipientIds = nextId
        ? [...new Set(record.recipientIds.map(id => id === previousId ? nextId : id))]
        : record.recipientIds.filter(id => id !== previousId);
      await s.update(table, record.id, { ...record, recipientIds }, tx);
    }
  }
}

export async function manage(s, op, p, admin) {
  if (op === "records") {
    check(
      ["campaigns", "templates", "recipients", "jobs"].includes(
        p.table,
      ),
      "Invalid record type.",
    );
    let page = await s.page(p.table, p.cursor);
    if (p.table === "jobs")
      page.items = page.items.map(
        ({
          id,
          campaignId,
          campaignName,
          email,
          status,
          attemptCount,
          scheduled,
          sent,
          errorMessage,
        }) => ({
          id,
          campaignId,
          campaignName,
          email,
          status,
          attemptCount,
          scheduled,
          sent,
          errorMessage,
        }),
      );
    return page;
  }
  if (op === "workspace") {
    let [cfg, sender] = await Promise.all([
      s.get("private", "settings"),
      s.get("private", "sender"),
    ]);
    let settings = cfg || defaults;
    return {
      ...settings,
      sender: isBrevoSender(sender) ? sender.email : "",
      used: sender
        ? (await s.get("quota", quotaId(sender.email, settings.timezone)))
            ?.used || 0
        : 0,
    };
  }
  if (op === "connect") return connect(s, p);
  if (op === "disconnect") return disconnect(s);
  if (op === "settings") {
    let { limit, timezone, interval } = p;
    check(
      Number.isInteger(limit) &&
        limit > 0 &&
        limit <= 60 &&
        Number.isInteger(interval) &&
        interval >= 60 &&
        interval <= 86400,
      "Set a quota of 1–60 and an interval of 60–86,400 seconds.",
    );
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    let old = await s.get("private", "settings");
    await s[old ? "update" : "create"]("private", "settings", {
      limit,
      timezone,
      interval,
    });
    return {};
  }
  if (op === "sheet") return readSheet(s, p.fileId);
  if (op === "delete-recipient") {
    check(typeof p.id === "string" && p.id, "Recipient not found.");
    await s.atomic(async (tx) => {
      if (!(await s.get("recipients", p.id, tx))) return;
      await updateRecipientReferences(s, p.id, null, tx);
      await s.del("recipients", p.id, tx);
    });
    return {};
  }
  if (op === "add-recipient" || op === "edit-recipient") {
    const editing = op === "edit-recipient";
    const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
    const name = typeof p.name === "string" ? p.name.trim() : "";
    const phone = typeof p.phone === "string" ? p.phone.trim() : "";
    check(emailOk(email), "Enter a valid email address.");
    check(name.length <= 120 && phone.length <= 40, "Name or phone is too long.");
    const id = hash(email);
    try {
      if (editing) {
        check(typeof p.id === "string" && p.id, "Recipient not found.");
        await s.atomic(async (tx) => {
          const previous = await s.get("recipients", p.id, tx);
          check(previous, "Recipient not found.");
          const recipient = { ...previous, id, email, name, phone };
          if (id === p.id) {
            await s.update("recipients", id, recipient, tx);
            return;
          }
          check(p.basis === true, "Confirm a basis for contacting this email address.");
          await s.create("recipients", id, { ...recipient, basisConfirmedBy: admin }, tx);
          await updateRecipientReferences(s, p.id, id, tx);
          await s.del("recipients", p.id, tx);
        });
      } else {
        check(p.basis === true, "Confirm a basis for contacting this recipient.");
        await s.create("recipients", id, {
          id, email, name, phone, fields: {}, importedAt: now(), basisConfirmedBy: admin,
        });
      }
    } catch (error) {
      if (error.code === 409) check(false, "This email address is already in Recipients.");
      throw error;
    }
    return { id };
  }
  if (op === "import") {
    check(p.basis === true, "Confirm a basis for contacting these recipients.");
    let sheet = await readSheet(s, p.fileId),
      r = validateRows(
        sheet,
        p.mapping,
        (await s.list("recipients")).map((r) => r.email),
      );
    let count = 0;
    for (let i = 0; i < r.valid.length; i += 90) {
      let rows = r.valid
        .slice(i, i + 90)
        .map((row) => ({ ...row, importedAt: now(), basisConfirmedBy: admin }));
      try {
        await s.createMany("recipients", rows);
        count += rows.length;
      } catch (e) {
        if (e.code !== 409) throw e;
        for (let row of rows) {
          try {
            await s.create("recipients", row.id, row);
            count++;
          } catch (e) {
            if (e.code !== 409) throw e;
          }
        }
      }
    }
    return { count };
  }
  if (
    op === "save" ||
    op === "template" ||
    op === "duplicate" ||
    op === "test"
  ) {
    let v = op === "duplicate" ? await s.get("campaigns", p.id) : p;
    check(v, "Campaign not found.");
    let data = draft({
        ...v,
        name: op === "duplicate" ? v.name + " (copy)" : v.name,
      }),
      table = op === "template" ? "templates" : "campaigns",
      id = op === "save" && p.id ? p.id : ID.unique();
    if (op === "test") {
      check(emailOk(p.testEmail), "Enter a valid test email.");
      let email = p.testEmail.toLowerCase(),
        rid = hash(email),
        sender = await s.get("private", "sender");
      check(
        isBrevoSender(sender) && data.subject && data.html,
        "Connect Brevo and enter a subject and message.",
      );
      let jid = hash(id + "|" + rid);
      await s.atomic(async (tx) => {
        await s.create(
          "campaigns",
          id,
          {
            ...data,
            recipientIds: [rid],
            name: "Test · " + data.name,
            sender: sender.email,
            created: now(),
            scheduled: now(),
            status: "Queued",
          },
          tx,
        );
        await s.create(
          "jobs",
          jid,
          {
            campaignId: id,
            recipientId: rid,
            email,
            recipient: { email, name: "Test", fields: {} },
            status: "Pending",
            attemptCount: 0,
            maxAttempts: 3,
            scheduled: now(),
            processing: null,
            lease: null,
            sent: null,
            messageId: null,
            idempotencyKey: jid,
            errorCode: null,
            errorMessage: null,
            dispatch: false,
          },
          tx,
        );
      });
      return { id, status: "Pending" };
    }
    await s.atomic(async (tx) => {
      let old = await s.get(table, id, tx);
      check(!old || old.status === "Draft", "Only drafts can be edited.");
      await s[old ? "update" : "create"](
        table,
        id,
        {
          ...data,
          created: old?.created || now(),
          scheduled: "",
          status: "Draft",
        },
        tx,
      );
    });
    return { id };
  }
  if (op === "start") {
    check(!p.scheduled, "Campaign scheduling is no longer available.");
    await start(s, p.id);
    return {};
  }
  if (op === "delete-campaign") {
    check(typeof p.id === "string" && p.id, "Campaign not found.");
    await s.atomic(async (tx) => {
      const campaign = await s.get("campaigns", p.id, tx);
      if (!campaign) return;
      check(inactiveCampaignStatuses.includes(campaign.status), "Cancel this campaign before deleting it.");
      const jobs = await s.list("jobs", [Query.equal("parent", p.id)], tx);
      check(
        jobs.every(job => !["Pending", "Retry Scheduled", "Processing"].includes(job.status)),
        "Wait for any in-progress sends to finish before deleting this campaign.",
      );
      for (const job of jobs) {
        await s.update("jobs", job.id, { ...job, campaignName: campaign.name }, tx);
      }
      await s.del("campaigns", p.id, tx);
    });
    return {};
  }
  if (["pause", "resume", "cancel", "archive"].includes(op)) {
    await s.atomic(async (tx) => {
      let c = await s.get("campaigns", p.id, tx);
      check(c, "Campaign not found.");
      let allowed = {
        pause: ["Scheduled", "Queued", "Sending"],
        resume: ["Paused"],
        cancel: ["Paused", "Scheduled", "Queued", "Sending"],
        archive: inactiveCampaignStatuses,
      };
      check(
        allowed[op].includes(c.status),
        "This operation is unavailable for the current status.",
      );
      await s.update(
        "campaigns",
        p.id,
        {
          ...c,
          ...(op === "archive"
            ? { archived: true }
            : {
                status: {
                  pause: "Paused",
                  resume: "Queued",
                  cancel: "Cancelled",
                }[op],
              }),
        },
        tx,
      );
      if (op === "cancel") {
        for (let j of await s.list("jobs", [Query.equal("parent", p.id)], tx)) {
          let current = await s.get("jobs", j.id, tx);
          if (
            ["Pending", "Retry Scheduled"].includes(current.status) ||
            (current.status === "Processing" && !current.dispatch)
          )
            await s.update(
              "jobs",
              j.id,
              { ...current, status: "Cancelled", completedAt: now() },
              tx,
            );
        }
      }
    });
    return {};
  }
  throw Object.assign(new Error("Unknown operation."), { public: true });
}
