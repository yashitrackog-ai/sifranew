import { createFirstAdmin } from "@/lib/auth";
import { getDb } from "@/db";
import { HttpError } from "@/lib/errors";
import { bearerToken, safeEqual } from "@/lib/security";
import { json, readJson, route } from "@/lib/http";
import { parseBody, setupSchema } from "@/lib/validators";

export const POST = route(async (req) => {
  const expected = process.env.ADMIN_SETUP_TOKEN;
  if (!expected) throw new HttpError(404, "Not found.");
  const provided = bearerToken(req) || req.headers.get("x-setup-token") || "";
  if (!safeEqual(provided, expected)) throw new HttpError(401, "Unauthorized.");
  const body = parseBody(setupSchema, await readJson(req));
  const result = await createFirstAdmin(await getDb(), body);
  if (!result.ok) return json({ error: result.error }, result.status);
  return json({ user: result.user }, 201);
});
