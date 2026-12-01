import { markCaseRead } from "@/lib/cases";
import { json, requireMutation, route } from "@/lib/http";

export const POST = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireMutation(req);
  await markCaseRead(db, user.id, id);
  return json({ ok: true });
});
