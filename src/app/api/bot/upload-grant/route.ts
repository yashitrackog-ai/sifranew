import { randomUUID } from "node:crypto";

import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";

import { getDb } from "@/db";
import { caseRecords } from "@/db/schema";
import { MAX_FILE_BYTES, RESULT_CONTENT_TYPES } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { extensionOf, sanitizeFileName } from "@/lib/files";
import { json, readJson, requireBot, route } from "@/lib/http";
import { eq } from "drizzle-orm";
import { parseBody, uploadGrantSchema } from "@/lib/validators";

export const POST = route(async (req) => {
  requireBot(req);
  const body = parseBody(uploadGrantSchema, await readJson(req));
  const db = await getDb();
  const existing = await db.query.caseRecords.findFirst({ where: eq(caseRecords.id, body.caseId) });
  if (!existing) throw new HttpError(404, "Case not found.");
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return json({ mode: "direct" as const });
  }
  const ext = extensionOf(sanitizeFileName(body.fileName));
  if (ext !== ".pdf" && ext !== ".docx") throw new HttpError(400, "Result files must be PDF or DOCX.");
  const pathname = `sifra-results/${body.caseId}/${randomUUID()}${ext}`;
  const clientToken = await generateClientTokenFromReadWriteToken({
    token: process.env.BLOB_READ_WRITE_TOKEN,
    pathname,
    maximumSizeInBytes: MAX_FILE_BYTES,
    allowedContentTypes: [...RESULT_CONTENT_TYPES],
    addRandomSuffix: false,
    validUntil: Date.now() + 10 * 60 * 1000,
  });
  return json({ mode: "blob" as const, pathname, clientToken });
});
