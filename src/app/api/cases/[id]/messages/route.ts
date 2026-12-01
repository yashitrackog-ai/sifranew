import { addMemberMessage } from "@/lib/cases";
import { json, readJson, requireMutation, route } from "@/lib/http";
import { messageSchema, parseBody } from "@/lib/validators";
import { fireWebhook } from "@/lib/webhook";

export const POST = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireMutation(req);
  const body = parseBody(messageSchema, await readJson(req));
  const created = await addMemberMessage(db, user.id, id, body);
  await fireWebhook({ event: created.event, caseId: id, memberId: user.id });
  return json({ messageId: created.messageId }, 201);
});
