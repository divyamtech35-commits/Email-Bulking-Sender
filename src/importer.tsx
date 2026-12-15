import { useState, useRef } from "react";
import { UploadCloud, FileSpreadsheet, Download, Check } from "lucide-react";
import {
  upload,
  api,
  inspect,
  downloadCsv,
  type Sheet,
  type Mapping,
} from "./api";
import { useWorkspace } from "./context";
import { Button } from "./ui";
export function Importer() {
  let { w, run, notify, go, busy } = useWorkspace(),
    [sheet, set] = useState<Sheet | null>(null),
    [fileId, id] = useState(""),
    [fileName, name] = useState(""),
    [basis, consent] = useState(false),
    [progress, up] = useState<number | null>(null),
    [mapping, map] = useState<Mapping>({ email: -1, name: -1, phone: -1 }),
    [drag, hover] = useState(false);
  let input = useRef<HTMLInputElement>(null);
  async function choose(f?: File) {
    if (!f) return;
    try {
      if (!/\.(csv|xlsx)$/i.test(f.name) || f.size > 2097152)
        throw Error("Choose a CSV or XLSX file up to 2 MB.");
      up(0);
      set(null);
      consent(false);
      let fileId = await upload(f, "imports", up),
        data: Sheet = await api("sheet", { fileId });
      id(fileId);
      name(f.name);
      set(data);
      let keys = data.headers.map((h) => h.trim().toLowerCase());
      map({
        email: keys.findIndex((k) =>
          ["email", "email address", "e-mail"].includes(k),
        ),
        name: keys.indexOf("name"),
        phone: keys.indexOf("phone"),
      });
    } catch (e) {
      notify((e as Error).message);
    } finally {
      up(null);
    }
  }
  const report = sheet ? inspect(sheet, mapping, w) : null;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Import Excel</h1>
          <p>
            Upload a recipient list, map its columns, and review before
            importing.
          </p>
        </div>
      </div>
      <section className="card form">
        <h2>Recipient file</h2>
        <button
          disabled={progress !== null}
          className={"drop " + (drag ? "drag" : "")}
          onDragOver={(e) => {
            e.preventDefault();
            hover(true);
          }}
          onDragLeave={() => hover(false)}
          onDrop={(e) => {
            e.preventDefault();
            hover(false);
            choose(e.dataTransfer.files[0]);
          }}
          onClick={() => input.current?.click()}
        >
          <UploadCloud size={32} />
          <strong>
            {progress !== null
              ? "Reading file · " + progress + "%"
              : fileName || "Choose a file or drag it here"}
          </strong>
          <small>XLSX or CSV · Up to 2 MB</small>
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept=".xlsx,.csv"
          onChange={(e) => choose(e.target.files?.[0])}
        />
      </section>
      {sheet && report && (
        <>
          <section className="card form">
            <h2>Column mapping</h2>
            <div className="formgrid">
              {(["email", "name", "phone"] as const).map((k) => (
                <label key={k}>
                  {k === "email"
                    ? "Email (required)"
                    : k === "name"
                      ? "Name"
                      : "Phone"}
                  <select
                    value={mapping[k]}
                    onChange={(e) => map({ ...mapping, [k]: +e.target.value })}
                  >
                    <option value={-1}>Choose column</option>
                    {sheet.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <small>
              Additional columns are available as personalization fields.
            </small>
            <div className="tablewrap">
              <table>
                <caption>File preview · first five rows</caption>
                <thead>
                  <tr>
                    {sheet.headers.map((h, i) => (
                      <th key={i}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      {r.map((c, j) => (
                        <td key={j}>{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card form">
            <h2>Import summary</h2>
            <div className="summaries">
              {[
                ["Total rows", sheet.rows.length],
                ["Valid addresses", sheet.rows.length - report.invalid.length],
                ["Invalid addresses", report.invalid.length],
                ["Duplicates", report.duplicates],
                ["Suppressed", report.suppressed],
                ["Importable", report.valid.length],
              ].map(([l, n]) => (
                <div key={l}>
                  <strong>{n}</strong>
                  <small>{l}</small>
                </div>
              ))}
            </div>
            {report.invalid.length > 0 && (
              <Button
                onClick={() =>
                  downloadCsv("invalid-recipients.csv", [
                    ["Row", "Email", "Reason", ...sheet.headers],
                    ...report.invalid.map((v) => [
                      v.row,
                      v.email,
                      v.reason,
                      ...sheet.rows[v.row - 2],
                    ]),
                  ])
                }
              >
                <Download size={15} />
                Download invalid records
              </Button>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={basis}
                onChange={(e) => consent(e.target.checked)}
              />
              I confirm these recipients have an appropriate basis for receiving
              the intended emails.
            </label>
            <Button
              variant="primary"
              disabled={
                !basis || mapping.email < 0 || !report.valid.length || busy
              }
              onClick={async () => {
                try {
                  let { count } = await run("import", {
                    fileId,
                    mapping,
                    basis,
                  });
                  notify(count + " recipients imported.");
                  go("Recipients");
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              <Check size={16} />
              Import {report.valid.length} recipients
            </Button>
          </section>
        </>
      )}
      {!sheet && (
        <section className="card form">
          <div className="row">
            <FileSpreadsheet size={20} />
            <h2>Supported columns</h2>
          </div>
          <p>
            Include an email column. Name, phone, company, and custom fields are
            optional.
          </p>
          <Button
            onClick={() =>
              downloadCsv("recipient-template.csv", [
                ["Name", "Email", "Phone", "Company"],
              ])
            }
          >
            <Download size={15} />
            Download CSV template
          </Button>
        </section>
      )}
    </>
  );
}
