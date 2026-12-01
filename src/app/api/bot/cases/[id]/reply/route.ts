import { randomUUID } from "node:crypto";

import { postSifraReply } from "@/lib/cases";
import { getDb } from "@/db";
import { MAX_FILE_BYTES } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { checkFile, isSafeResultPath } from "@/lib/files";
import { json, readJson, requireBot, route } from "@/lib/http";
import { deleteStored, readPrivatePath, saveLocalBytes, savePrivateBlob } from "@/lib/storage";
import { parseBody, replyJsonSchema } from "@/lib/validators";

type StoredFile = { fileName: string; mimeType: string; sizeBytes: number; storageKey: string };

async function storeChecked(
  bytes: Buffer,
  checked: { fileName: string; mimeType: string; sizeBytes: number },
  caseId: string,
) {
  const storageKey = process.env.BLOB_READ_WRITE_TOKEN
    ? await savePrivateBlob(
        `sifra-results/${caseId}/${randomUUID()}-${checked.fileName}`,
        bytes,
        checked.mimeType,
      )
    : await saveLocalBytes(bytes);
  return { ...checked, storageKey };
}

export const POST = route(async (req, ctx) => {
  requireBot(req);
  const { id } = await ctx.params;
  const contentType = req.headers.get("content-type") ?? "";
  const stored: StoredFile[] = [];
  let body = "";
  let committed = false;
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      body = String(form.get("body") ?? "");
      const files = form.getAll("file").filter((item): item is File => item instanceof File);
      if (files.length > 10) throw new HttpError(400, "Attach up to 10 files.");
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
        const bytes = Buffer.from(await file.arrayBuffer());
        const checked = checkFile({
          fileName: file.name,
          declaredType: file.type,
          bytes,
          kind: "result",
        });
        stored.push(await storeChecked(bytes, checked, id));
      }
    } else {
      const parsed = parseBody(replyJsonSchema, await readJson(req));
      body = parsed.body;
      for (const file of parsed.files ?? []) {
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.length > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
        const checked = checkFile({
          fileName: file.fileName,
          declaredType: file.mimeType,
          bytes,
          kind: "result",
        });
        stored.push(await storeChecked(bytes, checked, id));
      }
      for (const file of parsed.blobFiles ?? []) {
        if (!isSafeResultPath(id, file.pathname)) throw new HttpError(400, "Invalid result file.");
        const remote = await readPrivatePath(file.pathname);
        const checked = checkFile({
          fileName: file.fileName,
          declaredType: file.mimeType || remote.contentType,
          bytes: remote.bytes,
          kind: "result",
        });
        stored.push({ ...checked, storageKey: `vercel:${file.pathname}` });
      }
    }
    const result = await postSifraReply(await getDb(), id, { body, files: stored });
    committed = true;
    return json(result, 201);
  } catch (error) {
    if (!committed) {
      await Promise.all(stored.map((file) => deleteStored(file.storageKey).catch(() => undefined)));
    }
    throw error;
  }
});
