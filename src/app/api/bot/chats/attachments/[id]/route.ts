import { getAnyChatFile } from "@/lib/chat";
import { getDb } from "@/db";
import { HttpError } from "@/lib/errors";
import { fileResponse, route } from "@/lib/http";
import { bearerToken, safeEqual, verifyAttachmentDownload } from "@/lib/security";
import { readStored } from "@/lib/storage";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const expected = process.env.SIFRA_API_KEY ?? "";
  const token = bearerToken(req);
  const bearerOk = Boolean(expected && token && safeEqual(token, expected));
  const url = new URL(req.url);
  const signedOk = verifyAttachmentDownload(id, url.searchParams.get("exp"), url.searchParams.get("sig"));
  if (!bearerOk && !signedOk) throw new HttpError(401, "Unauthorized.");
  const file = await getAnyChatFile(await getDb(), id);
  if (!file || !file.storageKey || !file.fileName || !file.mimeType) {
    throw new HttpError(404, "File not found.");
  }
  const bytes = await readStored(file.storageKey);
  return fileResponse(bytes, file.fileName, file.mimeType);
});
