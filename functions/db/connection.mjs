import { readFileSync } from "node:fs";
import { createPublicKey } from "node:crypto";
import mysql from "mysql2/promise";

export function connectDatabase(env = process.env) {
  if (!env.MYSQL_URL) throw new Error("Set MYSQL_URL in .env.server.");
  const url = new URL(env.MYSQL_URL);
  const options = {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: 10,
  };
  if (env.MYSQL_TLS === "true") {
    options.ssl = {
      rejectUnauthorized: true,
      ...(env.MYSQL_TLS_CA_FILE
        ? { ca: readFileSync(env.MYSQL_TLS_CA_FILE) }
        : {}),
    };
  } else if (env.MYSQL_SERVER_PUBLIC_KEY_FILE) {
    try {
      const pem = readFileSync(env.MYSQL_SERVER_PUBLIC_KEY_FILE, "utf8");
      const key = createPublicKey(pem);
      if (
        !pem.includes("-----BEGIN PUBLIC KEY-----") ||
        key.asymmetricKeyType !== "rsa"
      )
        throw Error("Expected a MySQL RSA public key.");
      options.serverPublicKey = key;
    } catch (error) {
      throw new Error(
        "MYSQL_SERVER_PUBLIC_KEY_FILE must point to the readable MySQL server public_key.pem.",
        { cause: error },
      );
    }
  }
  return mysql.createPool(options);
}
