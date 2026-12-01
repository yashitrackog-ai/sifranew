import { randomUUID } from "node:crypto";

import { compare, hash } from "bcryptjs";
import { and, eq, gt, sql } from "drizzle-orm";

import type { AppDatabase } from "@/db";
import { loginAttempts, sessions, users } from "@/db/schema";
import {
  IP_FAILURE_LIMIT,
  LOGIN_FAILURE_LIMIT,
  LOGIN_ID_MAX_LENGTH,
  LOGIN_ID_MIN_LENGTH,
  LOGIN_WINDOW_MS,
  SESSION_MAX_AGE_SECONDS,
} from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { hmacBucket, randomToken, sha256 } from "@/lib/security";
import type { PublicUser, Role } from "@/lib/types";

const INVALID_LOGIN = "That login ID or password is not right.";
const DUMMY_HASH =
  process.env.BCRYPT_ROUNDS === "4"
    ? "$2b$04$SFuf5NSUASNq4VirJkeowuGWjnG0pjtpLaDcp/Rg5q1KDDmLvBiGq"
    : "$2b$12$FpzbE4Vgu/sLGlTV1Q0esu14zBEhtlxehkLT1jLxWneuQA5GyhjSO";

const LOGIN_ID = new RegExp(
  `^[a-z0-9._+@-]{${LOGIN_ID_MIN_LENGTH},${LOGIN_ID_MAX_LENGTH}}$`,
);

export function normalizeLoginId(value: string) {
  return value.trim().toLowerCase();
}

export function assertLoginId(value: string) {
  const loginId = normalizeLoginId(value);
  if (!LOGIN_ID.test(loginId)) {
    throw new HttpError(
      400,
      "Login ID must be 3–254 characters: letters, numbers, dots, dashes, underscores, @, or +.",
    );
  }
  return loginId;
}

export function assertPassword(value: string) {
  if (typeof value !== "string" || value.length < 10 || value.length > 200) {
    throw new HttpError(400, "Password must be 10 to 200 characters.");
  }
  return value;
}

export function assertDisplayName(value: string) {
  const name = value.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (name.length < 1 || name.length > 80) {
    throw new HttpError(400, "Name must be 1 to 80 characters.");
  }
  return name;
}

function rounds() {
  const parsed = Number(process.env.BCRYPT_ROUNDS ?? "12");
  if (!Number.isInteger(parsed) || parsed < 4 || parsed > 15) return 12;
  return parsed;
}

export async function hashPassword(password: string) {
  return hash(password, rounds());
}

export function toPublicUser(user: {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
}): PublicUser {
  return {
    id: user.id,
    loginId: user.loginId,
    displayName: user.displayName,
    role: user.role,
  };
}

export async function getSessionUser(db: AppDatabase, token: string | undefined) {
  if (!token) return null;
  const tokenHash = sha256(token);
  const session = await db.query.sessions.findFirst({
    where: eq(sessions.tokenHash, tokenHash),
    with: { user: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return null;
  }
  return session;
}

async function countRecent(db: AppDatabase, bucket: string) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.bucket, bucket), gt(loginAttempts.createdAt, since)));
  return Number(row?.count ?? 0);
}

async function recordFailure(db: AppDatabase, bucket: string) {
  await db.insert(loginAttempts).values({
    id: randomUUID(),
    bucket,
    createdAt: new Date(),
  });
}

async function clearFailures(db: AppDatabase, bucket: string) {
  await db.delete(loginAttempts).where(eq(loginAttempts.bucket, bucket));
}

export async function login(
  db: AppDatabase,
  input: { loginId: string; password: string; ip: string },
) {
  const loginId = normalizeLoginId(input.loginId || "");
  const loginBucket = hmacBucket(`login:${loginId}:${input.ip}`);
  const ipBucket = hmacBucket(`ip:${input.ip}`);
  const [loginFails, ipFails] = await Promise.all([
    countRecent(db, loginBucket),
    countRecent(db, ipBucket),
  ]);
  if (loginFails >= LOGIN_FAILURE_LIMIT || ipFails >= IP_FAILURE_LIMIT) {
    return {
      ok: false as const,
      status: 429,
      error: "Too many attempts. Wait a few minutes and try again.",
    };
  }

  const user = loginId
    ? await db.query.users.findFirst({ where: eq(users.loginId, loginId) })
    : null;
  const passwordOk = await compare(input.password ?? "", user?.passwordHash ?? DUMMY_HASH);
  if (!user || user.disabled || !passwordOk) {
    await recordFailure(db, loginBucket);
    await recordFailure(db, ipBucket);
    return { ok: false as const, status: 401, error: INVALID_LOGIN };
  }

  await clearFailures(db, loginBucket);
  const issued = await createSession(db, user.id);
  return {
    ok: true as const,
    token: issued.token,
    csrfToken: issued.csrfToken,
    user: toPublicUser(user),
  };
}

export async function createSession(db: AppDatabase, userId: string) {
  const token = randomToken();
  const csrfToken = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  await db.insert(sessions).values({
    id: randomUUID(),
    userId,
    tokenHash: sha256(token),
    csrfToken,
    expiresAt,
  });
  return { token, csrfToken, expiresAt };
}

export async function deleteSession(db: AppDatabase, token: string | undefined) {
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export async function deleteUserSessions(db: AppDatabase, userId: string) {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

async function adminExists(db: AppDatabase) {
  const row = await db.query.users.findFirst({ where: eq(users.role, "ADMIN") });
  return Boolean(row);
}

export async function createFirstAdmin(
  db: AppDatabase,
  input: { loginId: string; password: string; displayName: string },
) {
  if (await adminExists(db)) {
    return {
      ok: false as const,
      status: 410,
      error: "Setup is closed. An administrator already exists.",
    };
  }
  const loginId = assertLoginId(input.loginId);
  const password = assertPassword(input.password);
  const displayName = assertDisplayName(input.displayName);
  const taken = await db.query.users.findFirst({ where: eq(users.loginId, loginId) });
  if (taken) throw new HttpError(409, "That login ID is already in use.");
  const now = new Date();
  const user = {
    id: randomUUID(),
    loginId,
    passwordHash: await hashPassword(password),
    displayName,
    role: "ADMIN" as const,
    disabled: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(users).values(user);
  return { ok: true as const, user: toPublicUser(user) };
}

async function activeAdminCount(db: AppDatabase) {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "ADMIN"), eq(users.disabled, false)));
  return rows.length;
}

export async function createMember(
  db: AppDatabase,
  actorRole: Role,
  input: { loginId: string; password: string; displayName: string; role?: Role },
) {
  if (actorRole !== "ADMIN") throw new HttpError(403, "Only an administrator can add people.");
  const loginId = assertLoginId(input.loginId);
  const password = assertPassword(input.password);
  const displayName = assertDisplayName(input.displayName);
  const role: Role = input.role === "ADMIN" ? "ADMIN" : "MEMBER";
  const taken = await db.query.users.findFirst({ where: eq(users.loginId, loginId) });
  if (taken) throw new HttpError(409, "That login ID is already in use.");
  const now = new Date();
  const user = {
    id: randomUUID(),
    loginId,
    passwordHash: await hashPassword(password),
    displayName,
    role,
    disabled: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(users).values(user);
  return toPublicUser(user);
}

export async function updateMember(
  db: AppDatabase,
  actor: { id: string; role: Role },
  userId: string,
  input: {
    loginId?: string;
    password?: string;
    displayName?: string;
    role?: Role;
    disabled?: boolean;
  },
) {
  if (actor.role !== "ADMIN") throw new HttpError(403, "Only an administrator can change accounts.");
  const existing = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!existing) throw new HttpError(404, "Account not found.");

  const nextRole = input.role ?? existing.role;
  const nextDisabled = input.disabled ?? existing.disabled;
  const removesActiveAdmin =
    existing.role === "ADMIN" &&
    !existing.disabled &&
    (nextRole !== "ADMIN" || nextDisabled);
  if (removesActiveAdmin && (await activeAdminCount(db)) <= 1) {
    throw new HttpError(400, "Keep at least one active administrator.");
  }
  if (existing.id === actor.id && nextDisabled) {
    throw new HttpError(400, "You cannot disable your own account.");
  }

  const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (input.displayName !== undefined) patch.displayName = assertDisplayName(input.displayName);
  if (input.loginId !== undefined) {
    const loginId = assertLoginId(input.loginId);
    const taken = await db.query.users.findFirst({ where: eq(users.loginId, loginId) });
    if (taken && taken.id !== existing.id) throw new HttpError(409, "That login ID is already in use.");
    patch.loginId = loginId;
  }
  if (input.password !== undefined) patch.passwordHash = await hashPassword(assertPassword(input.password));
  if (input.role !== undefined) patch.role = nextRole;
  if (input.disabled !== undefined) patch.disabled = nextDisabled;

  await db.update(users).set(patch).where(eq(users.id, existing.id));
  if (input.password !== undefined || nextDisabled) {
    await deleteUserSessions(db, existing.id);
  }
  const updated = await db.query.users.findFirst({ where: eq(users.id, existing.id) });
  if (!updated) throw new HttpError(404, "Account not found.");
  return toPublicUser(updated);
}

export async function listMembers(db: AppDatabase, actorRole: Role) {
  if (actorRole !== "ADMIN") throw new HttpError(403, "Only an administrator can view accounts.");
  const rows = await db.query.users.findMany({
    orderBy: (table, { asc }) => [asc(table.displayName)],
  });
  return rows.map((user) => ({
    id: user.id,
    loginId: user.loginId,
    displayName: user.displayName,
    role: user.role,
    disabled: user.disabled,
    createdAt: user.createdAt.toISOString(),
  }));
}

export function sessionCookieMaxAge() {
  return SESSION_MAX_AGE_SECONDS;
}
