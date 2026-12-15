import { inspectArchive } from "./archive.mjs";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { check, hash } from "./store.mjs";
import { emailOk } from "./content.mjs";
export async function readSheet(s, id) {
  let opt = { bucketId: "imports", fileId: id },
    f = await s.storage.getFile(opt);
  check(
    f.sizeOriginal <= 2 * 1024 ** 2,
    "Recipient files must be 2 MB or smaller.",
  );
  let buf = Buffer.from(await s.storage.getFileDownload(opt)),
    rows = [];
  if (/\.csv$/i.test(f.name))
    rows = parse(buf, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 32768,
    });
  else {
    check(/\.xlsx$/i.test(f.name), "Choose a CSV or XLSX file.");
    await inspectArchive(buf);
    let wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    let sheet = wb.worksheets[0];
    check(
      sheet && sheet.actualRowCount <= 2001 && sheet.columnCount <= 40,
      "Use up to 2,000 rows and 40 columns.",
    );
    sheet.eachRow((row) => {
      let cells = [];
      row.eachCell({ includeEmpty: true }, (c) => cells.push(c.text));
      rows.push(cells);
    });
  }
  rows = rows
    .map((row) => row.map((v) => String(v ?? "").trim()))
    .filter((row) => row.some(Boolean));
  check(
    rows.length > 1 && rows.length <= 2001 && rows.every((r) => r.length <= 40),
    "Use a header and 1–2,000 rows, with up to 40 columns.",
  );
  check(
    Buffer.byteLength(JSON.stringify(rows)) < 1800000,
    "Mapped cell data exceeds the preview size limit. Split this file.",
  );
  return { headers: rows.shift(), rows };
}
export function validateRows(sheet, mapping, existing, suppressed) {
  const { headers, rows } = sheet;
  let seen = new Set(existing),
    blocked = new Set(suppressed),
    bad = [],
    valid = [],
    duplicates = 0,
    skipped = 0;
  check(
    Number.isInteger(mapping.email) &&
      mapping.email >= 0 &&
      mapping.email < headers.length,
    "Map the email column.",
  );
  rows.forEach((r, i) => {
    let email = (r[mapping.email] || "").trim().toLowerCase();
    if (!emailOk(email)) {
      bad.push({ row: i + 2, email, reason: "Invalid email address" });
      return;
    }
    if (blocked.has(email)) {
      skipped++;
      return;
    }
    if (seen.has(email)) {
      duplicates++;
      return;
    }
    seen.add(email);
    let fields = Object.fromEntries(
      headers
        .map((h, i) => [h.toLowerCase(), r[i] || ""])
        .filter(
          ([h]) =>
            /^[\w .-]{1,60}$/.test(h) &&
            !["constructor", "prototype", "__proto__"].includes(h),
        ),
    );
    valid.push({
      id: hash(email),
      email,
      name: r[mapping.name] || "",
      phone: r[mapping.phone] || "",
      fields,
    });
  });
  return {
    total: rows.length,
    invalid: bad,
    valid,
    duplicates,
    suppressed: skipped,
    validEmails: rows.length - bad.length,
  };
}
