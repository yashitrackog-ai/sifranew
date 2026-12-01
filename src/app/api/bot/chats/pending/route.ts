import { listPendingChats } from "@/lib/chat";
import { getDb } from "@/db";
import { json, requireBot, route } from "@/lib/http";
import { absoluteUrl, signChatDownload } from "@/lib/security";

export const GET = route(async (req) => {
  requireBot(req);
  const chats = await listPendingChats(await getDb(), (messageId) =>
    absoluteUrl(req, signChatDownload(messageId)),
  );
  return json({ chats });
});
