import { getOwnCase } from "@/lib/cases";
import { HttpError } from "@/lib/errors";
import { json, requireSession, route } from "@/lib/http";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireSession(req);
  const filing = await getOwnCase(db, user.id, id);
  if (!filing) throw new HttpError(404, "Case not found.");
  return json({ case: filing });
});
