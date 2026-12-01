import { listBotChatHistory } from "@/lib/chat";
import { getDb } from "@/db";
import { HttpError } from "@/lib/errors";
import { json, requireBot, route } from "@/lib/http";
import { absoluteUrl, signChatDownload } from "@/lib/security";

function parseSince(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, "since must be an ISO date/time.");
  return date;
}

// Read-only: does not change readBySifra/readByMember, so it is safe to call before or after replying.
export const GET = route(async (req, ctx) => {
  requireBot(req);
  const { userId } = await ctx.params;
  const url = new URL(req.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 50;
  if (!Number.isFinite(limit)) throw new HttpError(400, "limit must be a number.");
  const history = await listBotChatHistory(
    await getDb(),
    userId,
    { limit, before: url.searchParams.get("before"), since: parseSince(url.searchParams.get("since")) },
    (attachmentId) => absoluteUrl(req, signChatDownload(attachmentId)),
  );
  return json(history);
});
