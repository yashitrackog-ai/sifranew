import { listPendingWork } from "@/lib/cases";
import { getDb } from "@/db";
import { absoluteUrl, signAttachmentDownload } from "@/lib/security";
import { json, requireBot, route } from "@/lib/http";

export const GET = route(async (req) => {
  requireBot(req);
  const work = await listPendingWork(await getDb(), (attachmentId) =>
    absoluteUrl(req, signAttachmentDownload(attachmentId)),
  );
  return json({ work });
});
