import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { deliverBrevo, isBrevoSender } from "../services/brevo.mjs";
import { check, hash } from "../models/workspace.mjs";

const derive = promisify(scrypt);
const token = () => randomBytes(32).toString("hex");
const adminId = "admin";
const lifetime = 12 * 3600000;
export async function passwordHash(password, salt = token()) {
  check(
    typeof password === "string" &&
      password.length >= 12 &&
      password.length <= 256,
    "Use a password of 12–256 characters.",
  );
  return { salt, digest: (await derive(password, salt, 64)).toString("hex") };
}
export function sessionCookie(value, maxAge, secure) {
  return (
    "mailflow_session=" +
    value +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    maxAge +
    (secure ? "; Secure" : "")
  );
}
export function sessionId(req) {
  const value = (req.headers.cookie || "").match(
    /(?:^|;\s*)mailflow_session=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  return value ? hash(value) : null;
}
export async function currentUser(s, req) {
  const id = sessionId(req);
  if (!id) return null;
  const session = await s.get("sessions", id);
  if (!session || session.expires <= Date.now()) return null;
  const admin = await s.get("users", adminId);
  return admin && admin.digest === session.version
    ? { id: adminId, name: admin.name, email: admin.email }
    : null;
}
export async function auth(s, op, p, req, res, origin) {
  const secure = origin.startsWith("https:");
  if (op === "me") {
    const user = await currentUser(s, req);
    if (!user)
      throw Object.assign(Error("Sign in to continue."), { code: 401 });
    return user;
  }
  if (op === "logout") {
    const id = sessionId(req);
    if (id) await s.del("sessions", id);
    res.setHeader("Set-Cookie", sessionCookie("", 0, secure));
    return {};
  }
  if (op === "reset") {
    check(/^[a-f0-9]{64}$/.test(p.secret || ""), "Invalid reset link.");
    const id = hash(p.secret),
      credentials = await passwordHash(p.password);
    await s.atomic(async (tx) => {
      const reset = await s.get("resets", id, tx),
        admin = await s.get("users", adminId, tx);
      check(
        reset &&
          admin &&
          reset.expires > Date.now() &&
          reset.version === admin.digest,
        "Invalid or expired reset link.",
      );
      await s.update("users", adminId, { ...admin, ...credentials }, tx);
      await s.del("resets", id, tx);
    });
    return {};
  }

  const key = op === "login" ? "login" : "recovery";
  await s.atomic(async (tx) => {
    const previous = await s.get("auth_limits", key, tx);
    const limit =
      previous?.expires > Date.now()
        ? previous
        : { attempts: 0, expires: Date.now() + 900000 };
    if (limit.attempts >= (op === "login" ? 12 : 4))
      throw Object.assign(
        Error("Too many attempts. Try again in 15 minutes."),
        { code: 429 },
      );
    await s[previous ? "update" : "create"](
      "auth_limits",
      key,
      { ...limit, attempts: limit.attempts + 1 },
      tx,
    );
  });
  const admin = await s.get("users", adminId);
  const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
  if (op === "recover") {
    const sender = await s.get("private", "sender");
    check(isBrevoSender(sender), "Password recovery email is unavailable. Contact the workspace administrator.");
    if (admin?.email === email) {
      const secret = token(),
        url = new URL(origin);
      url.searchParams.set("secret", secret);
      await s.create("resets", hash(secret), {
        expires: Date.now() + 1800000,
        version: admin.digest,
      });
      await deliverBrevo(sender, {
        sender: { email: sender.email },
        to: [{ email: admin.email }],
        subject: "Reset your MailFlow password",
        textContent: "Reset your password within 30 minutes:\n" + url.href,
      });
    }
    return {};
  }
  const password =
    typeof p.password === "string" && p.password.length <= 256
      ? p.password
      : "";
  const attempt = await derive(
    password,
    admin?.salt || "mailflow-invalid-user",
    64,
  );
  if (
    !admin ||
    admin.email !== email ||
    !timingSafeEqual(attempt, Buffer.from(admin.digest, "hex"))
  )
    throw Object.assign(Error("Invalid email or password."), { code: 401 });
  const secret = token();
  await s.create("sessions", hash(secret), {
    expires: Date.now() + lifetime,
    version: admin.digest,
  });
  res.setHeader("Set-Cookie", sessionCookie(secret, lifetime / 1000, secure));
  return {};
}
