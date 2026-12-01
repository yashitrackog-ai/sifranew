import { createCaseForUser, listOwnCases } from "@/lib/cases";
import { json, readJson, requireMutation, requireSession, route } from "@/lib/http";
import { caseSchema, parseBody } from "@/lib/validators";
import { fireWebhook } from "@/lib/webhook";

export const GET = route(async (req) => {
  const { db, user } = await requireSession(req);
  return json({ cases: await listOwnCases(db, user.id) });
});

export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const body = parseBody(caseSchema, await readJson(req));
  const created = await createCaseForUser(db, user.id, body);
  await fireWebhook({ event: created.event, caseId: created.caseId, memberId: user.id });
  return json({ caseId: created.caseId }, 201);
});
