import { getOwnChatFile } from "@/lib/chat";
import { HttpError } from "@/lib/errors";
import { fileResponse, requireSession, route } from "@/lib/http";
import { readStored } from "@/lib/storage";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireSession(req);
  const file = await getOwnChatFile(db, user.id, id);
  if (!file || !file.storageKey || !file.fileName || !file.mimeType) {
    throw new HttpError(404, "File not found.");
  }
  const bytes = await readStored(file.storageKey);
  return fileResponse(bytes, file.fileName, file.mimeType);
});
