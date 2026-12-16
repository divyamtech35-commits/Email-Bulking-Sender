import sanitizeHtml from "sanitize-html";
import validator from "validator";
import { check } from "../models/workspace.mjs";
export const emailOk = (s) =>
  typeof s === "string" && validator.isEmail(s) && !/[\r\n]/.test(s);
export const clean = (s) =>
  sanitizeHtml(String(s || ""), {
    allowedTags: [
      "p",
      "br",
      "div",
      "span",
      "b",
      "strong",
      "em",
      "i",
      "u",
      "h2",
      "h3",
      "ul",
      "ol",
      "li",
      "a",
      "img",
      "table",
      "tr",
      "td",
      "th",
      "tbody",
      "font",
    ],
    allowedAttributes: {
      a: ["href"],
      img: ["src", "alt", "width"],
      font: ["size"],
      "*": ["style", "align"],
    },
    allowedStyles: {
      "*": {
        "text-align": [/^(left|right|center|justify)$/],
        "font-size": [/^\d{1,2}(px|pt)$/],
      },
    },
    allowedSchemes: ["https", "mailto"],
    allowProtocolRelative: false,
  });
export const fill = (s, r, html = false) =>
  s.replace(/{{\s*([\w .-]+?)\s*}}/g, (_, key) => {
    let v = String(
      { ...r.fields, name: r.name, email: r.email, phone: r.phone }[key] ?? "",
    );
    return html
      ? v.replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[c],
        )
      : v;
  });
export function draft(v) {
  check(
    typeof v.name === "string" && v.name.trim().length && v.name.length <= 160,
    "Enter a campaign name (up to 160 characters).",
  );
  check(
    [v.subject, v.senderName, v.replyTo].every(
      (x) => typeof x === "string" && x.length <= 998 && !/[\r\n]/.test(x),
    ),
    "Invalid message headers.",
  );
  check(!v.replyTo || emailOk(v.replyTo), "Enter a valid reply-to email.");
  check(
    typeof v.html === "string" && v.html.length <= 80000,
    "Message is too large.",
  );
  check(
    Array.isArray(v.attachments) &&
      v.attachments.length <= 10 &&
      v.attachments.every((a) => a && typeof a.id === "string"),
    "Invalid attachments.",
  );
  check(
    Array.isArray(v.recipientIds) &&
      v.recipientIds.length <= 90 &&
      v.recipientIds.every((id) => typeof id === "string"),
    "Select up to 90 recipients per campaign.",
  );
  return {
    name: v.name.trim(),
    senderName: v.senderName,
    replyTo: v.replyTo,
    subject: v.subject,
    html: clean(v.html),
    attachments: v.attachments.map(({ id, name, size }) => ({
      id,
      name: String(name).slice(0, 120),
      size: Number(size),
    })),
    recipientIds: [...new Set(v.recipientIds)],
  };
}
