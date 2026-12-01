import { deleteSession } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/constants";
import { json, requireMutation, route, sessionCookieOptions } from "@/lib/http";

export const POST = route(async (req) => {
  const { db } = await requireMutation(req);
  await deleteSession(db, req.cookies.get(SESSION_COOKIE)?.value);
  const response = json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return response;
});
