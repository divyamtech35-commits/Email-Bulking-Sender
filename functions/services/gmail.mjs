import nodemailer from "nodemailer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { convert } from "html-to-text";
import { fileTypeFromBuffer } from "file-type";
import { check } from "../models/workspace.mjs";
import { clean, fill, emailOk } from "./content.mjs";
function key() {
  let k = Buffer.from(process.env.TOKEN_KEY || "", "base64");
  check(k.length === 32, "Configure the sender encryption key.");
  return k;
}
function seal(token) {
  let iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv),
    data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((b) => b.toString("base64"))
    .join(".");
}
function open(value) {
  let [iv, tag, data] = value.split(".").map((x) => Buffer.from(x, "base64")),
    d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString();
}
export function isSmtpSender(sender) {
  return sender?.transport === "gmail-smtp" && !sender.revoked;
}

function transport(email, password) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: email, pass: password },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

export async function connect(s, input) {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.appPassword === "string" ? input.appPassword.replace(/\s/g, "") : "";
  check(emailOk(email), "Enter a valid Gmail or Google Workspace email address.");
  check(/^[a-zA-Z0-9]{16}$/.test(password), "Enter your 16-character Google App Password.");
  const token = seal(password);
  const smtp = transport(email, password);
  try {
    await smtp.verify();
  } catch (error) {
    check(false, error.code === "EAUTH"
      ? "Gmail rejected the sign-in. Check your email address and Google App Password."
      : "Could not connect to Gmail SMTP. Check that outbound port 465 is available.");
  } finally {
    smtp.close();
  }
  const sender = { email, token, transport: "gmail-smtp" };
  await s.atomic(async (tx) => {
    const old = await s.get("private", "sender", tx);
    await s[old ? "update" : "create"]("private", "sender", sender, tx);
  });
  return {};
}

export async function disconnect(s) {
  await s.atomic(tx => s.del("private", "sender", tx));
  return {};
}

export async function buildMime(s, msg, r, sender) {
  check(emailOk(r.email), "Invalid recipient address.");
  const attachments = [];
  let total = 0;
  for (let a of msg.attachments) {
    const opt = { fileId: a.id };
    const f = await s.storage.getFile(opt);
    total += f.sizeOriginal;
    check(
      f.sizeOriginal <= 5 * 1024 ** 2 && total <= 15 * 1024 ** 2,
      "Attachment size exceeds the limit.",
    );
    let content = Buffer.from(await s.storage.getFileDownload(opt)),
      kind = await fileTypeFromBuffer(content),
      ext = f.name.split(".").pop().toLowerCase();
    check(
      ["pdf", "docx", "xlsx", "jpg", "jpeg", "png"].includes(ext) &&
        kind?.ext === (ext === "jpeg" ? "jpg" : ext),
      "Unsupported attachment content.",
    );
    attachments.push({ filename: f.name, content });
  }
  let html = clean(fill(msg.html, r, true)),
    raw = await new MailComposer({
      from: { name: msg.senderName, address: sender.email },
      to: { name: "", address: r.email },
      replyTo: msg.replyTo || undefined,
      subject: fill(msg.subject, r).replace(/[\r\n]/g, " "),
      html,
      text: convert(html),
      attachments,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
      .compile()
      .build();
  check(raw.length <= 25 * 1024 ** 2, "Encoded email exceeds 25 MB.");
  return raw;
}
export async function prepare(s, msg, r, sender) {
  const raw = await buildMime(s, msg, r, sender);
  const password = open(sender.token);
  return async () => {
    const smtp = transport(sender.email, password);
    try {
      return await smtp.sendMail({ envelope: {from: sender.email, to: [r.email]}, raw });
    } finally {
      smtp.close();
    }
  };
}
