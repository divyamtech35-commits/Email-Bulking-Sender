import isEmail from "validator/lib/isEmail";
import { blank, blankDraft, inactiveCampaignStatuses, type Workspace } from "../models/types";
export const preview =
  import.meta.env.DEV && import.meta.env.VITE_LOCAL_PREVIEW === "true";
const local: Workspace = structuredClone(blank);
const files = new Map<string, File>();

async function post(path: string, op: string, p: Record<string, unknown> = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op, p }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload)
    throw Error(payload?.error || "The MailFlow server is unavailable.");
  return payload;
}
const authenticate = (op: string, p?: Record<string, unknown>) =>
  post("/api/auth", op, p);
export const account = {
  get: () => authenticate("me"),
  createEmailPasswordSession: (p: { email: string; password: string }) =>
    authenticate("login", p),
  createRecovery: (p: { email: string }) => authenticate("recover", p),
  updateRecovery: (p: { secret: string; password: string }) =>
    authenticate("reset", p),
  deleteSession: () => authenticate("logout"),
};
export async function upload(
  file: File,
  progress: (n: number) => void,
): Promise<string> {
  if (preview) {
    const id = crypto.randomUUID();
    files.set(id, file);
    progress(100);
    return id;
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/files");
    request.responseType = "json";
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(Math.round((100 * e.loaded) / e.total));
    };
    request.onerror = () => reject(Error("Upload failed."));
    request.onload = () => {
      if (request.status === 201 && request.response?.id)
        resolve(request.response.id);
      else reject(Error(request.response?.error || "Upload failed."));
    };
    request.send(file);
  });
}
export async function viewFile(id: string) {
  const file = files.get(id);
  return file
    ? URL.createObjectURL(file)
    : "/api/files/" + encodeURIComponent(id);
}
async function localSheet(id: string) {
  let file = files.get(id);
  if (!file) throw Error("Choose the file again.");
  let values: string[][] = [];
  if (/\.csv$/i.test(file.name)) {
    const { parse } = await import("csv-parse/browser/esm/sync");
    values = parse(await file.text(), {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } else {
    let { Workbook } = await import("exceljs");
    let w = new Workbook();
    await w.xlsx.load(await file.arrayBuffer());
    w.worksheets[0]?.eachRow((r) => {
      let row: string[] = [];
      r.eachCell({ includeEmpty: true }, (c) => row.push(c.text));
      values.push(row);
    });
  }
  values = values
    .map((r) => r.map((v) => v.trim()))
    .filter((r) => r.some(Boolean));
  if (
    values.length < 2 ||
    values.length > 2001 ||
    values.some((r) => r.length > 40)
  )
    throw Error("Use a header and 1–2,000 rows with up to 40 columns.");
  return { headers: values.shift()!, rows: values };
}
export interface Sheet {
  headers: string[];
  rows: string[][];
}
export interface Mapping {
  email: number;
  name: number;
  phone: number;
}
export function inspect(sheet: Sheet, m: Mapping, w: Workspace) {
  let invalid: { row: number; email: string; reason: string }[] = [],
    valid: Workspace["recipients"] = [],
    duplicates = 0,
    seen = new Set(w.recipients.map((r) => r.email));
  sheet.rows.forEach((r, i) => {
    let email = (r[m.email] || "").trim().toLowerCase();
    if (!isEmail(email)) {
      invalid.push({ row: i + 2, email, reason: "Invalid email address" });
      return;
    }
    if (seen.has(email)) {
      duplicates++;
      return;
    }
    seen.add(email);
    valid.push({
      id: email,
      email,
      name: r[m.name] || "",
      phone: r[m.phone] || "",
      fields: Object.fromEntries(
        sheet.headers.map((h, i) => [h.toLowerCase(), r[i] || ""]),
      ),
    });
  });
  return { invalid, valid, duplicates };
}
// Commands use different payloads according to the manager operation.
const remote = (op: string, p: Record<string, unknown> = {}) =>
  post("/api/workspace", op, p);
export async function api(
  op: string,
  p: Record<string, any> = {},
): Promise<any> {
  if (!preview) {
    if (op !== "workspace") return remote(op, p);
    const loadTable = async (table: string) => {
      let items: any[] = [],
        cursor = null;
      do {
        let page = await remote("records", { table, cursor });
        items.push(...page.items);
        cursor = page.cursor;
      } while (cursor);
      return [table, items] as const;
    };
    let [meta, records] = await Promise.all([
      remote("workspace"),
      Promise.all(
        ["campaigns", "templates", "recipients", "jobs"].map(loadTable),
      ),
    ]);
    let data = { ...meta, ...Object.fromEntries(records) };
    data.campaigns.sort((a: { created: string }, b: { created: string }) =>
      b.created.localeCompare(a.created),
    );
    return data;
  }
  if (op === "workspace") return structuredClone(local);
  if (op === "sheet") return localSheet(p.fileId);
  if (op === "delete-recipient") {
    local.recipients = local.recipients.filter((recipient) => recipient.id !== p.id);
    for (const draft of [...local.campaigns.filter(c => c.status === "Draft"), ...local.templates])
      draft.recipientIds = draft.recipientIds.filter(id => id !== p.id);
    return {};
  }
  if (op === "add-recipient" || op === "edit-recipient") {
    const previous = op === "edit-recipient"
      ? local.recipients.find((recipient) => recipient.id === p.id)
      : undefined;
    if (op === "edit-recipient" && !previous) throw Error("Recipient not found.");
    const email = p.email.trim().toLowerCase();
    const name = p.name.trim();
    const phone = p.phone.trim();
    if (!isEmail(email)) throw Error("Enter a valid email address.");
    if (name.length > 120 || phone.length > 40) throw Error("Name or phone is too long.");
    if (previous?.email !== email && p.basis !== true)
      throw Error("Confirm a basis for contacting this recipient.");
    if (local.recipients.some((recipient) => recipient.email === email && recipient.id !== previous?.id))
      throw Error("This email address is already in Recipients.");
    const recipient = { ...previous, id: email, email, name, phone, fields: previous?.fields || {} };
    if (previous) {
      local.recipients = local.recipients.map(item => item.id === previous.id ? recipient : item);
      for (const draft of [...local.campaigns.filter(c => c.status === "Draft"), ...local.templates])
        draft.recipientIds = [...new Set(draft.recipientIds.map(id => id === previous.id ? email : id))];
    } else local.recipients.push(recipient);
    return { id: email };
  }
  if (op === "import") {
    if (!p.basis) throw Error("Confirm recipient consent.");
    let { valid } = inspect(await localSheet(p.fileId), p.mapping, local);
    local.recipients.push(...valid);
    return { count: valid.length };
  }
  if (op === "save" || op === "template" || op === "duplicate") {
    let template = op === "template",
      src = op === "duplicate" ? local.campaigns.find((c) => c.id === p.id) : p;
    if (!src?.name?.trim()) throw Error("Enter a campaign name.");
    let id = op === "save" && p.id ? p.id : crypto.randomUUID();
    let v = {
      ...blankDraft,
      ...src,
      id,
      name: src.name + (op === "duplicate" ? " (copy)" : ""),
      status: "Draft",
      created: new Date().toISOString(),
      scheduled: "",
    };
    const k = template ? "templates" : "campaigns";
    local[k] = [v, ...local[k].filter((c) => c.id !== id)];
    return { id };
  }
  if (op === "archive") {
    let c = local.campaigns.find((c) => c.id === p.id);
    if (c) c.archived = true;
    return {};
  }
  if (op === "delete-campaign") {
    const campaign = local.campaigns.find(c => c.id === p.id);
    if (!campaign) return {};
    if (!inactiveCampaignStatuses.includes(campaign.status))
      throw Error("Cancel this campaign before deleting it.");
    if (local.jobs.some(job => job.campaignId === p.id && ["Pending", "Retry Scheduled", "Processing"].includes(job.status)))
      throw Error("Wait for any in-progress sends to finish before deleting this campaign.");
    for (const job of local.jobs.filter(job => job.campaignId === p.id))
      job.campaignName = campaign.name;
    local.campaigns = local.campaigns.filter(c => c.id !== p.id);
    return {};
  }
  if (op === "settings") {
    new Intl.DateTimeFormat("en", { timeZone: p.timezone });
    Object.assign(local, p);
    return {};
  }
  throw Error(
    "Connect the MailFlow backend and Gmail sender to use live sending.",
  );
}
export function downloadCsv(name: string, rows: unknown[][]) {
  let csv = rows
      .map((row) =>
        row
          .map((v) => {
            let s = String(v ?? "");
            if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n"),
    a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
