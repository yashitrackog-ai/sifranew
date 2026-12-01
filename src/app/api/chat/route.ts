import { getAssistantConfig } from "@/lib/assistant/settings";
import { chatSummary, listOwnChat, postMemberChat } from "@/lib/chat";
import { json, readJson, requireMutation, requireSession, route } from "@/lib/http";
import { chatPostSchema, parseBody } from "@/lib/validators";
import { fireWebhook } from "@/lib/webhook";

export const GET = route(async (req) => {
  const { db, user } = await requireSession(req);
  const url = new URL(req.url);
  if (url.searchParams.get("summary") === "1") {
    return json(await chatSummary(db, user.id));
  }
  const cursor = url.searchParams.get("cursor");
  const markRead = url.searchParams.get("markRead") === "1";
  const [chat, config] = await Promise.all([
    listOwnChat(db, user.id, { cursor, markRead }),
    getAssistantConfig(db),
  ]);
  return json({ ...chat, assistant: config.active });
});

export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const body = parseBody(chatPostSchema, await readJson(req));
  const message = await postMemberChat(db, user.id, body);
  const config = await getAssistantConfig(db);
  // With Grok on, the browser streams the reply from /api/chat/reply. Otherwise the external
  // sifra bot is notified and answers through the bot API.
  if (config.active === "webhook") await fireWebhook({ event: "chat.message", memberId: user.id });
  return json({ message, waiting: true, assistant: config.active }, 201);
});
