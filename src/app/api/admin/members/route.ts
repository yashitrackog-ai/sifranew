import { createMember, listMembers } from "@/lib/auth";
import { json, readJson, requireMutation, requireSession, route } from "@/lib/http";
import { memberCreateSchema, parseBody } from "@/lib/validators";

export const GET = route(async (req) => {
  const { db, user } = await requireSession(req);
  return json({ members: await listMembers(db, user.role) });
});

export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const body = parseBody(memberCreateSchema, await readJson(req));
  const member = await createMember(db, user.role, body);
  return json({ member }, 201);
});
