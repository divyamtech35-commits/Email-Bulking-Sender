import { Account, Client } from "node-appwrite";
import {
  store,
  hash,
  defaults,
  quotaId,
  now,
  ID,
  check,
  Query,
} from "./store.mjs";
import { draft, emailOk } from "./content.mjs";
import { start, processJob } from "./queue.mjs";
import { connect, callback, disconnect } from "./gmail.mjs";
import { readSheet, validateRows } from "./import.mjs";
async function manage(s, op, p, admin) {
  if (op === "records") {
    check(
      ["campaigns", "templates", "recipients", "jobs", "suppression"].includes(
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
          email,
          status,
          attemptCount,
          scheduled,
          sent,
          errorMessage,
        }) => ({
          id,
          campaignId,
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
      sender: sender && !sender.revoked ? sender.email : "",
      used: sender
        ? (await s.get("quota", quotaId(sender.email, settings.timezone)))
            ?.used || 0
        : 0,
    };
  }
  if (op === "connect") return connect(s, admin);
  if (op === "callback") return callback(s, admin, p);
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
  if (op === "import") {
    check(p.basis === true, "Confirm a basis for contacting these recipients.");
    let sheet = await readSheet(s, p.fileId),
      r = validateRows(
        sheet,
        p.mapping,
        (await s.list("recipients")).map((r) => r.email),
        (await s.list("suppression")).map((r) => r.email),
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
  if (op === "suppress") {
    let email = String(p.email).trim().toLowerCase();
    check(emailOk(email), "Enter a valid email address.");
    await s.create("suppression", hash(email), {
      email,
      reason: String(p.reason || "").slice(0, 240),
    });
    return {};
  }
  if (op === "unsuppress") {
    await s.del("suppression", p.id);
    return {};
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
        sender && !sender.revoked && data.subject && data.html,
        "Connect Gmail and enter a subject and message.",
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
            gmailId: null,
            idempotencyKey: jid,
            errorCode: null,
            errorMessage: null,
            dispatch: false,
          },
          tx,
        );
      });
      await processJob(s, jid);
      return { id, status: (await s.get("jobs", jid)).status };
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
    await start(s, p.id, p.scheduled);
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
        archive: [
          "Draft",
          "Completed",
          "Partially Completed",
          "Failed",
          "Cancelled",
        ],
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
        for (let j of await s.list("jobs", [Query.equal("parent", p.id)])) {
          let current = await s.get("jobs", j.id, tx);
          if (
            ["Pending", "Retry Scheduled"].includes(current.status) ||
            (current.status === "Processing" && !current.dispatch)
          )
            await s.update(
              "jobs",
              j.id,
              { ...current, status: "Cancelled" },
              tx,
            );
        }
      }
    });
    return {};
  }
  throw Object.assign(new Error("Unknown operation."), { public: true });
}
export default async ({ req, res, error }) => {
  try {
    let jwt = req.headers["x-appwrite-user-jwt"];
    if (!jwt) return res.json({ error: "Sign in to continue." }, 401);
    let client = new Client()
        .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
        .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
        .setJWT(jwt),
      account = await new Account(client).get();
    if (account.$id !== process.env.ADMIN_ID)
      return res.json({ error: "Administrator access required." }, 403);
    let { op, p = {} } = req.bodyJson;
    return res.json(await manage(store(req), op, p, account.$id));
  } catch (e) {
    error("Manager request failed: " + String(e.code || e.name));
    return res.json(
      {
        error: e.public
          ? e.message
          : e.code === 409
            ? "Another change was made. Refresh and try again."
            : "Request failed. Check the connection and try again.",
      },
      e.public ? 400 : e.code === 409 ? 409 : 500,
    );
  }
};
