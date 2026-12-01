import { stageUpload } from "@/lib/cases";
import { MAX_FILE_BYTES } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { checkFile, isSafeMemberPath } from "@/lib/files";
import { json, readJson, requireMutation, route } from "@/lib/http";
import { readPrivatePath } from "@/lib/storage";
import { parseBody, registerUploadSchema } from "@/lib/validators";
import { del } from "@vercel/blob";

export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const body = parseBody(registerUploadSchema, await readJson(req));
  if (!isSafeMemberPath(user.id, body.pathname)) throw new HttpError(400, "Invalid upload.");
  if (body.sizeBytes > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
  const stored = await readPrivatePath(body.pathname);
  const checked = checkFile({
    fileName: body.fileName,
    declaredType: body.mimeType || stored.contentType,
    bytes: stored.bytes,
    kind: "member",
  });
  try {
    const upload = await stageUpload(db, user.id, {
      ...checked,
      storageKey: `vercel:${body.pathname}`,
    });
    return json({ upload }, 201);
  } catch (error) {
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      await del(body.pathname, { token: process.env.BLOB_READ_WRITE_TOKEN }).catch(() => undefined);
    }
    throw error;
  }
});
