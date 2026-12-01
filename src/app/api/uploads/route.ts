import { MAX_FILE_BYTES } from "@/lib/constants";
import { stageUpload } from "@/lib/cases";
import { checkFile } from "@/lib/files";
import { HttpError } from "@/lib/errors";
import { json, requireMutation, route } from "@/lib/http";
import { deleteStored, saveLocalBytes, savePrivateBlob } from "@/lib/storage";

export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Choose a file to upload.");
  if (file.size > MAX_FILE_BYTES) throw new HttpError(400, "Each file must be 25 MB or smaller.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const checked = checkFile({
    fileName: file.name,
    declaredType: file.type,
    bytes,
    kind: "member",
  });
  const storageKey = process.env.BLOB_READ_WRITE_TOKEN
    ? await savePrivateBlob(`members/${user.id}/${crypto.randomUUID()}-${checked.fileName}`, bytes, checked.mimeType)
    : await saveLocalBytes(bytes);
  try {
    const upload = await stageUpload(db, user.id, { ...checked, storageKey });
    return json({ upload }, 201);
  } catch (error) {
    await deleteStored(storageKey);
    throw error;
  }
});
