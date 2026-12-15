import { google } from "googleapis";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { convert } from "html-to-text";
import { fileTypeFromBuffer } from "file-type";
import { hash, check } from "./store.mjs";
import { clean, fill, emailOk } from "./content.mjs";
const oauth = () =>
  new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.OAUTH_REDIRECT_URL,
  );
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
export async function connect(s, admin) {
  key();
  let state = randomBytes(32).toString("hex");
  await s.create("states", hash(state), {
    admin,
    expires: Date.now() + 600000,
  });
  return {
    url: oauth().generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: ["openid", "email", "https://www.googleapis.com/auth/gmail.send"],
      state,
    }),
  };
}
export async function callback(s, admin, { state, code }) {
  let id = hash(String(state));
  await s.atomic(async (tx) => {
    let v = await s.get("states", id, tx);
    check(
      v?.admin === admin && v.expires > Date.now(),
      "Connection request expired. Connect Gmail again.",
    );
    await s.del("states", id, tx);
  });
  let auth = oauth(),
    { tokens } = await auth.getToken(code);
  check(
    tokens.scope
      ?.split(" ")
      .includes("https://www.googleapis.com/auth/gmail.send"),
    "Grant the Gmail sending permission to connect.",
  );
  let ticket = await auth.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  let p = ticket.getPayload();
  check(
    p.email_verified && emailOk(p.email) && tokens.refresh_token,
    "Google did not authorize offline sending.",
  );
  let sender = { email: p.email, token: seal(tokens.refresh_token) };
  await s.atomic(async (tx) => {
    let old = await s.get("private", "sender", tx);
    await s[old ? "update" : "create"]("private", "sender", sender, tx);
  });
  return {};
}
export async function disconnect(s) {
  let sender = await s.get("private", "sender");
  if (sender) {
    try {
      await oauth().revokeToken(open(sender.token));
    } catch (e) {
      if (e.response?.status !== 400) throw e;
    }
    await s.del("private", "sender");
  }
  return {};
}
export async function buildMime(s, msg, r, sender) {
  check(emailOk(r.email), "Invalid recipient address.");
  const attachments = [];
  let total = 0;
  for (let a of msg.attachments) {
    let opt = { bucketId: "attachments", fileId: a.id },
      f = await s.storage.getFile(opt);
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
  let auth = oauth();
  auth.setCredentials({ refresh_token: open(sender.token) });
  await auth.getAccessToken();
  return () =>
    google
      .gmail({ version: "v1", auth })
      .users.messages.send(
        { userId: "me", requestBody: { raw: raw.toString("base64url") } },
        { retry: false, timeout: 20000 },
      );
}
