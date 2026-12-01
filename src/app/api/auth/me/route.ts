import { toPublicUser } from "@/lib/auth";
import { json, requireSession, route } from "@/lib/http";

export const GET = route(async (req) => {
  const { user, session } = await requireSession(req);
  return json({ user: toPublicUser(user), csrfToken: session.csrfToken });
});
