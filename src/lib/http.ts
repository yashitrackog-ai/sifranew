import { NextResponse, type NextRequest } from "next/server";

import { getDb, type AppDatabase } from "@/db";
import { getSessionUser } from "@/lib/auth";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { contentDisposition } from "@/lib/files";
import { bearerToken, isSameOrigin, safeEqual } from "@/lib/security";
import type { PublicUser } from "@/lib/types";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function fileResponse(bytes: Buffer, fileName: string, mimeType: string) {
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": contentDisposition(fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function sessionCookieOptions(maxAge = SESSION_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

type Handler = (req: NextRequest, ctx: RouteCtx) => Promise<Response>;
type RouteCtx = { params: Promise<Record<string, string>> };

export function route(handler: Handler) {
  return async (req: NextRequest, ctx: RouteCtx) => {
    try {
      return await handler(req, ctx ?? { params: Promise.resolve({}) });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error instanceof Error ? error.message : "request failed");
      return json({ error: "Something went wrong." }, 500);
    }
  };
}

export async function requireSession(req: NextRequest) {
  const db = await getDb();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = await getSessionUser(db, token);
  if (!session || session.user.disabled) throw new HttpError(401, "Sign in required.");
  return { db, session, user: session.user };
}

export async function requireMutation(req: NextRequest) {
  const auth = await requireSession(req);
  if (!isSameOrigin(req) || !safeEqual(req.headers.get("x-csrf-token") ?? "", auth.session.csrfToken)) {
    throw new HttpError(403, "Request blocked.");
  }
  return auth;
}

export function requireBot(req: NextRequest) {
  const expected = process.env.SIFRA_API_KEY ?? "";
  const token = bearerToken(req);
  if (!expected || !token || !safeEqual(token, expected)) {
    throw new HttpError(401, "Unauthorized.");
  }
}

export function requireAdmin(user: { role: PublicUser["role"] }) {
  if (user.role !== "ADMIN") throw new HttpError(403, "Only an administrator can do that.");
}

export async function readJson(req: Request) {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Send a JSON body.");
  }
}

export type Authed = {
  db: AppDatabase;
  user: {
    id: string;
    loginId: string;
    displayName: string;
    role: PublicUser["role"];
    disabled: boolean;
  };
  session: { csrfToken: string };
};
