import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { HttpError } from "@/lib/errors";

export function storageRoot() {
  return process.env.DATA_DIR ?? path.join(process.cwd(), ".data");
}

function blobDir() {
  return path.join(storageRoot(), "blobs");
}

function assertLocalId(id: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new HttpError(400, "Invalid file.");
  return id;
}

export function blobConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export async function saveLocalBytes(bytes: Buffer) {
  if (process.env.VERCEL) {
    throw new HttpError(500, "BLOB_READ_WRITE_TOKEN is required on Vercel so case files are not stored on the function disk.");
  }
  const id = randomUUID();
  const dir = blobDir();
  await mkdir(dir, { recursive: true });
  const root = path.resolve(dir);
  const file = path.resolve(root, id);
  if (!file.startsWith(root + path.sep)) throw new HttpError(400, "Invalid file.");
  await writeFile(file, bytes, { mode: 0o600 });
  return `local:${id}`;
}

export async function savePrivateBlob(pathname: string, bytes: Buffer, contentType: string) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return saveLocalBytes(bytes);
  const { put } = await import("@vercel/blob");
  const blob = await put(pathname, bytes, {
    access: "private",
    token,
    contentType,
    addRandomSuffix: true,
  });
  return `vercel:${blob.pathname}`;
}

export async function readStored(storageKey: string) {
  if (storageKey.startsWith("local:")) {
    const id = assertLocalId(storageKey.slice("local:".length));
    const root = path.resolve(blobDir());
    const file = path.resolve(root, id);
    if (!file.startsWith(root + path.sep)) throw new HttpError(400, "Invalid file.");
    try {
      return await readFile(file);
    } catch {
      throw new HttpError(404, "File not found.");
    }
  }
  if (storageKey.startsWith("vercel:")) {
    const pathname = storageKey.slice("vercel:".length);
    if (pathname.includes("..") || pathname.startsWith("/")) throw new HttpError(400, "Invalid file.");
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    if (!token) throw new HttpError(500, "Blob storage is not configured.");
    const { get } = await import("@vercel/blob");
    const result = await get(pathname, { access: "private", token });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new HttpError(404, "File not found.");
    }
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }
  throw new HttpError(404, "File not found.");
}

export async function deleteStored(storageKey: string) {
  if (storageKey.startsWith("local:")) {
    const id = assertLocalId(storageKey.slice("local:".length));
    const root = path.resolve(blobDir());
    const file = path.resolve(root, id);
    if (!file.startsWith(root + path.sep)) return;
    await rm(file, { force: true });
    return;
  }
  if (storageKey.startsWith("vercel:")) {
    const pathname = storageKey.slice("vercel:".length);
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    if (!token) return;
    const { del } = await import("@vercel/blob");
    await del(pathname, { token });
  }
}

export async function readPrivatePath(pathname: string) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new HttpError(400, "Blob storage is not configured.");
  if (pathname.includes("..") || pathname.startsWith("/")) throw new HttpError(400, "Invalid upload.");
  const { get } = await import("@vercel/blob");
  const result = await get(pathname, { access: "private", token, useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new HttpError(400, "That upload could not be found.");
  }
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  return { bytes, contentType: result.blob.contentType };
}
