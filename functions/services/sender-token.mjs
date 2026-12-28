import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { check } from "../models/workspace.mjs";
function key() {
  let k = Buffer.from(process.env.TOKEN_KEY || "", "base64");
  check(k.length === 32, "Configure the sender encryption key.");
  return k;
}
export function seal(token) {
  let iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv),
    data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((b) => b.toString("base64"))
    .join(".");
}
export function open(value) {
  let [iv, tag, data] = value.split(".").map((x) => Buffer.from(x, "base64")),
    d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString();
}
