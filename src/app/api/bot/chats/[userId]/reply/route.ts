import { randomUUID } from "node:crypto";

import { postSifraChat } from "@/lib/chat";
import { getDb } from "@/db";
import { MAX_FILE_BYTES, MAX_FILES_PER_MESSAGE } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { checkFile } from "@/lib/files";
import { json, readJson, requireBot, route } from "@/lib/http";
import { deleteStored, saveLocalBytes, savePrivateBlob } from "@/lib/storage";
import { parseBody, replyJsonSchema } from "@/lib/validators";

type StoredFile = { fileName: string; mimeType: string; sizeBytes: number; storageKey: string };

async function storeOne(
  bytes: Buffer,
  checked: { fileName: string; mimeType: string; sizeBytes: number },
  userId: string,
) {
  const storageKey = process.env.BLOB_READ_WRITE_TOKEN
    ? await savePrivateBlob(`sifra-chat/${userId}/${randomUUID()}-${checked.fileName}`, bytes, checked.mimeType)
    : await saveLocalBytes(bytes);
  return { ...checked, storageKey };
}

export const POST = route(async (req, ctx) => {
  requireBot(req);
  const { userId } = await ctx.params;
  const contentType = req.headers.get("content-type") ?? "";
  const stored: StoredFile[] = [];
  let body = "";
  let committed = false;
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      body = String(form.get("body") ?? "");
      const files = form.getAll("file").filter((item): item is File => item instanceof File);
      if (files.length > MAX_FILES_PER_MESSAGE) {
        throw new HttpError(400, `Attach up to ${MAX_FILES_PER_MESSAGE} files.`);
      }
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
        const bytes = Buffer.from(await file.arrayBuffer());
        const checked = checkFile({
          fileName: file.name,
          declaredType: file.type,
          bytes,
          kind: "result",
        });
        stored.push(await storeOne(bytes, checked, userId));
      }
    } else {
      const parsed = parseBody(replyJsonSchema, await readJson(req));
      body = parsed.body;
      const files = parsed.files ?? [];
      if (files.length + (parsed.blobFiles?.length ?? 0) > MAX_FILES_PER_MESSAGE) {
        throw new HttpError(400, `Attach up to ${MAX_FILES_PER_MESSAGE} files.`);
      }
      if ((parsed.blobFiles?.length ?? 0) > 0) {
        throw new HttpError(400, "Upload chat files with the request, up to 10 PDF or DOCX files.");
      }
      for (const file of files) {
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.length > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
        const checked = checkFile({
          fileName: file.fileName,
          declaredType: file.mimeType,
          bytes,
          kind: "result",
        });
        stored.push(await storeOne(bytes, checked, userId));
      }
    }
    const result = await postSifraChat(await getDb(), userId, { body, files: stored });
    committed = true;
    return json(result, 201);
  } catch (error) {
    if (!committed) {
      await Promise.all(stored.map((file) => deleteStored(file.storageKey).catch(() => undefined)));
    }
    throw error;
  }
});
