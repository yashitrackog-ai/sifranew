import { getOwnAttachment } from "@/lib/cases";
import { HttpError } from "@/lib/errors";
import { fileResponse, requireSession, route } from "@/lib/http";
import { readStored } from "@/lib/storage";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireSession(req);
  const file = await getOwnAttachment(db, user.id, id);
  if (!file) throw new HttpError(404, "File not found.");
  const bytes = await readStored(file.storageKey);
  return fileResponse(bytes, file.fileName, file.mimeType);
});
