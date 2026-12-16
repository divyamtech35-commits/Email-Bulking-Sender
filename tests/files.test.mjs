import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readSheet } from "../functions/services/import.mjs";
import { buildMime, connect, prepare } from "../functions/services/gmail.mjs";
const require = createRequire(
  new URL("../functions/package.json", import.meta.url),
);
const ExcelJS = require("exceljs");
function storage(name, data) {
  return {
    storage: {
      getFile: async () => ({ name, sizeOriginal: data.length }),
      getFileDownload: async () => data,
    },
  };
}
test("reads an actual XLSX workbook, including an empty cell and a blank row", async () => {
  let w = new ExcelJS.Workbook(),
    sheet = w.addWorksheet("Recipients");
  sheet.addRows([
    ["Name", "EMAIL", "Phone"],
    [" Alice ", "alice@example.com", ""],
    [],
    ["", "bob@example.com", "123"],
  ]);
  let buf = await w.xlsx.writeBuffer();
  let r = await readSheet(storage("list.xlsx", buf), "file");
  assert.deepEqual(r.headers, ["Name", "EMAIL", "Phone"]);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0][0], "Alice");
  assert.equal(r.rows[1][1], "bob@example.com");
});
test("CSV handles quoted commas, BOM and embedded line breaks", async () => {
  let buf = Buffer.from(
    '\uFEFFName,Email\r\n"Doe, Jane",jane@example.com\r\n"Line\nTwo",two@example.com',
  );
  let r = await readSheet(storage("recipients.csv", buf), "file");
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0][0], "Doe, Jane");
  assert.equal(r.rows[1][0], "Line\nTwo");
});
test("Gmail MIME has one recipient, plain and HTML parts, and validated attachment", async () => {
  let pdf = Buffer.from("%PDF-1.4\n%%EOF"),
    message = {
      senderName: "MailFlow",
      subject: "Hello {{name}}",
      html: "<p>Hello {{name}}</p>",
      attachments: [{ id: "attachment" }],
    };
  let r = { email: "client@example.com", name: "Jane", fields: {} },
    s = { email: "sender@example.com" };
  let raw = (
    await buildMime(storage("details.pdf", pdf), message, r, s)
  ).toString();
  assert.match(raw, /^To: client@example.com\r?$/m);
  assert.doesNotMatch(raw, /^(Cc|Bcc):/im);
  assert.match(raw, /Subject: Hello Jane/);
  assert.match(raw, /text\/plain/);
  assert.match(raw, /text\/html/);
  assert.match(raw, /filename=details.pdf/);
  await assert.rejects(
    buildMime(storage("details.pdf", Buffer.from("not a pdf")), message, r, s),
    /Unsupported attachment/,
  );
});


test("Gmail SMTP verifies credentials, encrypts them, and sends one addressed message", async (t) => {
  const { default: nodemailer } = await import("../functions/node_modules/nodemailer/dist/esm/nodemailer.js");
  let sender;
  let sent;
  const smtp = t.mock.method(nodemailer, "createTransport", () => ({
    verify: async () => true,
    close() {},
    async sendMail(message) {
      sent = message;
      return { messageId: "<smtp-test@example.com>" };
    },
  }));
  const previousKey = process.env.TOKEN_KEY;
  process.env.TOKEN_KEY = Buffer.alloc(32, 1).toString("base64");
  t.after(() => {
    if (previousKey === undefined) delete process.env.TOKEN_KEY;
    else process.env.TOKEN_KEY = previousKey;
  });
  const s = {
    atomic: async (fn) => fn(),
    get: async () => null,
    async create(_table, _id, value) { sender = value; },
  };
  const appPassword = "abcd efgh ijkl mnop";
  await connect(s, { email: "sender@gmail.com", appPassword });
  assert.equal(sender.transport, "gmail-smtp");
  assert.notEqual(sender.token, appPassword.replaceAll(" ", ""));
  const recipient = { email: "recipient@example.com", fields: {} };
  const message = { senderName: "MailFlow", subject: "Test", html: "<p>Test</p>", attachments: [] };
  const dispatch = await prepare(s, message, recipient, sender);
  assert.equal((await dispatch()).messageId, "<smtp-test@example.com>");
  assert.deepEqual(sent.envelope, { from: sender.email, to: [recipient.email] });
  const [options] = smtp.mock.calls[1].arguments;
  assert.equal(options.host, "smtp.gmail.com");
  assert.equal(options.port, 465);
  assert.equal(options.secure, true);
  assert.equal(options.auth.pass, appPassword.replaceAll(" ", ""));
});
