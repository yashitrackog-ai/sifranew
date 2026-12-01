import { deleteOwnStaged } from "@/lib/cases";
import { json, requireMutation, route } from "@/lib/http";

export const DELETE = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireMutation(req);
  await deleteOwnStaged(db, user.id, id);
  return json({ ok: true });
});
