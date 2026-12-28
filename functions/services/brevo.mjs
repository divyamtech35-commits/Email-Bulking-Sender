import { convert } from "html-to-text";
import { fileTypeFromBuffer } from "file-type";
import { check } from "../models/workspace.mjs";
import { clean, fill, emailOk } from "./content.mjs";
import { seal, open } from "./sender-token.mjs";

const base = "https://api.brevo.com/v3";
export function isBrevoSender(sender) {
  return sender?.transport === "brevo-api" && !sender.revoked && !!sender.token;
}
async function request(key, path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: { "api-key": key, "content-type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    const error = new Error("Brevo request failed.");
    error.responseCode = response.status;
    throw error;
  }
  return response.json();
}
export async function connect(s, input) {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  check(emailOk(email), "Enter a valid Brevo sender email.");
  check(apiKey.length >= 20 && apiKey.length <= 256 && !/\s/.test(apiKey),
    "Enter your Brevo API key.");
  let verified = false;
  try {
    for (let offset = 0; ; offset += 50) {
      const result = await request(apiKey, "/senders?limit=50&offset=" + offset);
      const senders = result.senders || [];
      verified = senders.some(x => x.active && x.email?.toLowerCase() === email);
      if (verified || senders.length < 50) break;
    }
  } catch (error) {
    check(false, [401, 403].includes(error.responseCode)
      ? "Brevo rejected the API key or account access."
      : "Could not reach Brevo to verify the sender.");
  }
  check(verified, "Verify this sender in Brevo before connecting it.");
  const sender = { email, token: seal(apiKey), transport: "brevo-api" };
  await s.atomic(async tx => {
    const old = await s.get("private", "sender", tx);
    await s[old ? "update" : "create"]("private", "sender", sender, tx);
  });
  return {};
}
export async function disconnect(s) {
  await s.atomic(tx => s.del("private", "sender", tx));
  return {};
}
export async function buildMessage(s, msg, recipient, sender) {
  check(emailOk(recipient.email), "Invalid recipient address.");
  const attachment = [];
  let total = 0;
  for (const a of msg.attachments || []) {
    const file = await s.storage.getFile({ fileId: a.id });
    total += file.sizeOriginal;
    check(file.sizeOriginal <= 5 * 1024 ** 2 && total <= 15 * 1024 ** 2,
      "Attachment size exceeds the limit.");
    const content = Buffer.from(await s.storage.getFileDownload({ fileId: a.id }));
    const kind = await fileTypeFromBuffer(content);
    const ext = file.name.split(".").pop().toLowerCase();
    check(["pdf", "docx", "xlsx", "jpg", "jpeg", "png"].includes(ext) &&
      kind?.ext === (ext === "jpeg" ? "jpg" : ext), "Unsupported attachment content.");
    attachment.push({ name: file.name, content: content.toString("base64") });
  }
  const htmlContent = clean(fill(msg.html, recipient, true));
  const subject = fill(msg.subject, recipient).replace(/[\r\n]/g, " ");
  const payload = {
    sender: { email: sender.email, ...(msg.senderName ? { name: msg.senderName } : {}) },
    to: [{ email: recipient.email, ...(recipient.name ? { name: recipient.name } : {}) }],
    subject, htmlContent, textContent: convert(htmlContent),
    ...(msg.replyTo ? { replyTo: { email: msg.replyTo } } : {}),
    ...(attachment.length ? { attachment } : {})
  };
  check(Buffer.byteLength(JSON.stringify(payload)) <= 25 * 1024 ** 2, "Email exceeds the size limit.");
  return payload;
}
export async function deliverBrevo(sender, payload) {
  const result = await request(open(sender.token), "/smtp/email", {
    method: "POST", body: JSON.stringify(payload)
  });
  if (!result.messageId) throw Error("Brevo acceptance could not be confirmed.");
  return { messageId: result.messageId };
}
export async function prepare(s, msg, recipient, sender) {
  check(isBrevoSender(sender), "Connect Brevo first.");
  const payload = await buildMessage(s, msg, recipient, sender);
  return () => deliverBrevo(sender, payload);
}
