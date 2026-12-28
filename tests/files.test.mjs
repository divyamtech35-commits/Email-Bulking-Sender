import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readSheet } from "../functions/services/import.mjs";
import { buildMessage, connect, prepare } from "../functions/services/brevo.mjs";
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
test("Brevo builds one personalized message with validated attachments", async () => {
  const pdf = Buffer.from("%PDF-1.4\n%%EOF");
  const message = { senderName: "MailFlow", subject: "Hello {{name}}",
    html: "<p>Hello {{name}}</p>", attachments: [{ id: "attachment" }] };
  const recipient = { email: "client@example.com", name: "Jane", fields: {} };
  const sender = { email: "sender@example.com" };
  const payload = await buildMessage(storage("details.pdf", pdf), message, recipient, sender);
  assert.deepEqual(payload.to, [{ email: recipient.email, name: "Jane" }]);
  assert.equal(payload.subject, "Hello Jane");
  assert.match(payload.htmlContent, /Hello Jane/);
  assert.match(payload.textContent, /Hello Jane/);
  assert.equal(payload.attachment[0].content, pdf.toString("base64"));
  await assert.rejects(buildMessage(storage("details.pdf", Buffer.from("not a pdf")),
    message, recipient, sender), /Unsupported attachment/);
});

test("Brevo verifies a sender and submits one message over HTTPS", async (t) => {
  const previousKey = process.env.TOKEN_KEY;
  process.env.TOKEN_KEY = Buffer.alloc(32, 1).toString("base64");
  t.after(() => {
    if (previousKey === undefined) delete process.env.TOKEN_KEY;
    else process.env.TOKEN_KEY = previousKey;
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.includes("/senders")
      ? { senders: [{ email: "sender@example.com", active: true }] }
      : { messageId: "<brevo-id>" }), { status: 200 });
  });
  let sender;
  const store = { atomic: async fn => fn(), get: async () => null,
    async create(_table, _id, value) { sender = value; } };
  const apiKey = "example-api-key-123456789";
  await connect(store, { email: "sender@example.com", apiKey });
  assert.equal(sender.transport, "brevo-api");
  assert.notEqual(sender.token, apiKey);
  const dispatch = await prepare(store, { senderName: "MailFlow", subject: "Test",
    html: "<p>Test</p>", attachments: [] }, { email: "recipient@example.com", fields: {} }, sender);
  assert.equal((await dispatch()).messageId, "<brevo-id>");
  assert.match(calls[1].url, /\/smtp\/email$/);
  assert.equal(calls[1].options.headers["api-key"], apiKey);
  assert.equal(JSON.parse(calls[1].options.body).to.length, 1);
});
