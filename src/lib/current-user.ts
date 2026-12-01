import { cookies } from "next/headers";
import { connection } from "next/server";

import { getDb } from "@/db";
import { getSessionUser, toPublicUser } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/constants";

export async function getCurrentUser() {
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await getSessionUser(await getDb(), token);
  if (!session || session.user.disabled) return null;
  return { user: toPublicUser(session.user), csrfToken: session.csrfToken };
}
