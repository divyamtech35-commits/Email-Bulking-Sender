import isEmail from "validator/lib/isEmail";
import {
  Account,
  Client,
  Functions,
  Storage,
  ID,
  ExecutionMethod,
} from "appwrite";
import { blank, blankDraft, type Workspace } from "./types";
export const configured = !!(
  import.meta.env.VITE_APPWRITE_PROJECT_ID &&
  import.meta.env.VITE_APPWRITE_ENDPOINT
);
export const preview = !configured && import.meta.env.DEV;
const client = new Client();
if (configured)
  client
    .setEndpoint(import.meta.env.VITE_APPWRITE_ENDPOINT)
    .setProject(import.meta.env.VITE_APPWRITE_PROJECT_ID);
export const account = new Account(client);
const functions = new Functions(client),
  storage = new Storage(client);
const local: Workspace = structuredClone(blank),
  files = new Map<string, File>();
// The development workspace is session-memory only. Production always requires Appwrite.
export async function upload(
  file: File,
  bucket: string,
  progress: (n: number) => void,
) {
  if (preview) {
    let id = crypto.randomUUID();
    files.set(id, file);
    progress(100);
    return id;
  }
  let f = await storage.createFile({
    bucketId: bucket,
    fileId: ID.unique(),
    file,
    onProgress: (e) => progress(Math.round(e.progress)),
  });
  return f.$id;
}
export async function viewFile(id: string) {
  let file = files.get(id);
  if (file) return URL.createObjectURL(file);
  return String(storage.getFileView({ bucketId: "attachments", fileId: id }));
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
    suppressed = 0,
    seen = new Set(w.recipients.map((r) => r.email)),
    blocked = new Set(w.suppression.map((r) => r.email));
  sheet.rows.forEach((r, i) => {
    let email = (r[m.email] || "").trim().toLowerCase();
    if (!isEmail(email)) {
      invalid.push({ row: i + 2, email, reason: "Invalid email address" });
      return;
    }
    if (blocked.has(email)) {
      suppressed++;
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
  return { invalid, valid, duplicates, suppressed };
}
// Commands use different payloads according to the manager operation.
async function remote(op: string, p: Record<string, any> = {}): Promise<any> {
  if (!configured) throw Error("Configure Appwrite to access this workspace.");
  const e = await functions.createExecution({
    functionId: import.meta.env.VITE_MANAGER_ID || "campaign-manager",
    body: JSON.stringify({ op, p }),
    async: false,
    method: ExecutionMethod.POST,
  });
  let data;
  try {
    data = JSON.parse(e.responseBody);
  } catch {
    throw Error("The campaign service is unavailable.");
  }
  if (e.responseStatusCode >= 400 || data.error)
    throw Error(data.error || "Request failed.");
  return data;
}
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
        ["campaigns", "templates", "recipients", "jobs", "suppression"].map(
          loadTable,
        ),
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
  if (op === "suppress") {
    let email = p.email.trim().toLowerCase();
    if (local.suppression.some((r) => r.email === email))
      throw Error("Address already suppressed.");
    local.suppression.push({ id: email, email, reason: p.reason });
    return {};
  }
  if (op === "unsuppress") {
    local.suppression = local.suppression.filter((r) => r.id !== p.id);
    return {};
  }
  if (op === "archive") {
    let c = local.campaigns.find((c) => c.id === p.id);
    if (c) c.archived = true;
    return {};
  }
  if (op === "settings") {
    new Intl.DateTimeFormat("en", { timeZone: p.timezone });
    Object.assign(local, p);
    return {};
  }
  throw Error(
    "Connect an Appwrite project and Gmail sender to use live sending.",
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
