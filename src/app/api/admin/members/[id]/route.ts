import { updateMember } from "@/lib/auth";
import { json, readJson, requireMutation, route } from "@/lib/http";
import { memberPatchSchema, parseBody } from "@/lib/validators";

export const PATCH = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const { db, user } = await requireMutation(req);
  const body = parseBody(memberPatchSchema, await readJson(req));
  const member = await updateMember(db, user, id, body);
  return json({ member, signedOut: Boolean(body.password) && id === user.id });
});
