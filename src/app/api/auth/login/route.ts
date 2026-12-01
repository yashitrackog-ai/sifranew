import { login } from "@/lib/auth";
import { getDb } from "@/db";
import { SESSION_COOKIE } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { clientIp, isSameOrigin } from "@/lib/security";
import { json, readJson, route, sessionCookieOptions } from "@/lib/http";
import { loginSchema, parseBody } from "@/lib/validators";

export const POST = route(async (req) => {
  if (!isSameOrigin(req)) throw new HttpError(403, "Request blocked.");
  const body = parseBody(loginSchema, await readJson(req));
  const result = await login(await getDb(), {
    loginId: body.loginId,
    password: body.password,
    ip: clientIp(req),
  });
  if (!result.ok) return json({ error: result.error }, result.status);
  const response = json({ user: result.user, csrfToken: result.csrfToken });
  response.cookies.set(SESSION_COOKIE, result.token, sessionCookieOptions());
  return response;
});
