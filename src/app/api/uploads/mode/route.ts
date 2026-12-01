import { MAX_FILE_BYTES } from "@/lib/constants";
import { json, requireSession, route } from "@/lib/http";
import { blobConfigured } from "@/lib/storage";

export const GET = route(async (req) => {
  await requireSession(req);
  return json({
    mode: blobConfigured() ? "blob" : "direct",
    maxBytes: MAX_FILE_BYTES,
  });
});
