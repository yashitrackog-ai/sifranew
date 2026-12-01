import { listRecentChats } from "@/lib/chat";
import { getDb } from "@/db";
import { HttpError } from "@/lib/errors";
import { json, requireBot, route } from "@/lib/http";

// Read-only list of members with chat activity, newest first.
export const GET = route(async (req) => {
  requireBot(req);
  const url = new URL(req.url);
  const sinceParam = url.searchParams.get("since");
  const since = sinceParam ? new Date(sinceParam) : null;
  if (since && Number.isNaN(since.getTime())) throw new HttpError(400, "since must be an ISO date/time.");
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 50;
  if (!Number.isFinite(limit)) throw new HttpError(400, "limit must be a number.");
  return json({ chats: await listRecentChats(await getDb(), { since, limit }) });
});
