import { markCaseInProgress } from "@/lib/cases";
import { getDb } from "@/db";
import { json, requireBot, route } from "@/lib/http";

export const POST = route(async (req, ctx) => {
  requireBot(req);
  const { id } = await ctx.params;
  return json(await markCaseInProgress(await getDb(), id));
});
