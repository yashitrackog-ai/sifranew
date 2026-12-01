import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DOWNLOAD_URL_TTL_SECONDS } from "@/lib/constants";
import { storageRoot } from "@/lib/storage";

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken() {
  return randomBytes(32).toString("base64url");
}

export function sessionSecret() {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 16) return configured;
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to at least 16 characters.");
  }
  const file = path.join(storageRoot(), "dev-session-secret");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const generated = randomBytes(32).toString("base64url");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, generated, { mode: 0o600 });
  return generated;
}

export function hmacBucket(label: string) {
  return createHmac("sha256", sessionSecret()).update(label).digest("hex");
}

export function isSameOrigin(req: { headers: Headers; url: string }) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  // Prefer the Host header. Fall back to the absolute request URL when a runtime
  // omits Host. Do not trust a client-supplied x-forwarded-host for this check.
  const host = req.headers.get("host") || new URL(req.url).host;
  return originHost === host;
}

export function clientIp(req: { headers: Headers }) {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 80);
  }
  const real = req.headers.get("x-real-ip")?.trim();
  return real ? real.slice(0, 80) : "unknown";
}

export function bearerToken(req: { headers: Headers }) {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice("Bearer ".length).trim();
}

export function signAttachmentDownload(attachmentId: string, nowMs = Date.now()) {
  const key = process.env.SIFRA_API_KEY;
  if (!key) throw new Error("SIFRA_API_KEY is not set.");
  const exp = Math.floor(nowMs / 1000) + DOWNLOAD_URL_TTL_SECONDS;
  const sig = createHmac("sha256", key).update(`${attachmentId}.${exp}`).digest("base64url");
  return `/api/bot/attachments/${attachmentId}?exp=${exp}&sig=${sig}`;
}

export function signChatDownload(messageId: string, nowMs = Date.now()) {
  const key = process.env.SIFRA_API_KEY;
  if (!key) throw new Error("SIFRA_API_KEY is not set.");
  const exp = Math.floor(nowMs / 1000) + DOWNLOAD_URL_TTL_SECONDS;
  const sig = createHmac("sha256", key).update(`${messageId}.${exp}`).digest("base64url");
  return `/api/bot/chats/attachments/${messageId}?exp=${exp}&sig=${sig}`;
}

export function verifyAttachmentDownload(
  attachmentId: string,
  exp: string | null,
  sig: string | null,
  nowMs = Date.now(),
) {
  const key = process.env.SIFRA_API_KEY;
  if (!key || !exp || !sig) return false;
  if (!/^\d+$/.test(exp)) return false;
  const expSeconds = Number(exp);
  if (expSeconds < Math.floor(nowMs / 1000)) return false;
  const expected = createHmac("sha256", key)
    .update(`${attachmentId}.${expSeconds}`)
    .digest("base64url");
  return safeEqual(expected, sig);
}

export function absoluteUrl(req: { headers: Headers; url?: string }, pathAndQuery: string) {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  if (host) return `${proto}://${host}${pathAndQuery}`;
  if (req.url) return new URL(pathAndQuery, req.url).toString();
  return pathAndQuery;
}
