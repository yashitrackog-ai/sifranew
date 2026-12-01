import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, gte, inArray, lt, lte, or, sql } from "drizzle-orm";

import type { AppDatabase } from "@/db";
import { chatAttachments, chatMessages, loginAttempts, stagedUploads, users } from "@/db/schema";
import { CHAT_GET_LIMIT, CHAT_POST_LIMIT, CHAT_RATE_WINDOW_MS, MAX_FILES_PER_MESSAGE } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { hmacBucket } from "@/lib/security";

export type ChatRole = "member" | "sifra";

export type ChatAttachmentView = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

export type ChatMessageView = {
  id: string;
  role: ChatRole;
  body: string;
  createdAt: string;
  attachments: ChatAttachmentView[];
};

type ChatRow = typeof chatMessages.$inferSelect;
type StoredFile = { fileName: string; mimeType: string; sizeBytes: number; storageKey: string };

function legacyAttachment(row: ChatRow): ChatAttachmentView | null {
  if (!row.storageKey || !row.fileName || !row.mimeType || row.sizeBytes == null) return null;
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
  };
}

export function toChatMessage(row: ChatRow, files: ChatAttachmentView[] = []): ChatMessageView {
  const attachments = [...files];
  const legacy = legacyAttachment(row);
  if (legacy && !attachments.some((file) => file.id === legacy.id)) attachments.unshift(legacy);
  return {
    id: row.id,
    role: row.role,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    attachments,
  };
}

async function filesByMessage(db: AppDatabase, rows: ChatRow[]) {
  const ids = rows.map((row) => row.id);
  const linked = ids.length
    ? await db.select().from(chatAttachments).where(inArray(chatAttachments.messageId, ids))
    : [];
  const grouped = new Map<string, ChatAttachmentView[]>();
  for (const file of linked) {
    const list = grouped.get(file.messageId) ?? [];
    list.push({
      id: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    });
    grouped.set(file.messageId, list);
  }
  return grouped;
}

export async function assertChatRate(db: AppDatabase, userId: string, kind: "get" | "post" | "reply") {
  const bucket = hmacBucket(`chat-${kind}:${userId}`);
  const since = new Date(Date.now() - CHAT_RATE_WINDOW_MS);
  const limit = kind === "get" ? CHAT_GET_LIMIT : CHAT_POST_LIMIT;
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.bucket, bucket), gt(loginAttempts.createdAt, since)));
  if (Number(row?.count ?? 0) >= limit) {
    throw new HttpError(
      429,
      kind !== "get"
        ? "Too many messages. Wait a moment and try again."
        : "Too many requests. Wait a moment and try again.",
    );
  }
  await db.insert(loginAttempts).values({ id: randomUUID(), bucket, createdAt: new Date() });
}

export async function chatSummary(db: AppDatabase, userId: string) {
  await assertChatRate(db, userId, "get");
  return { unreadCount: await unreadChatCount(db, userId) };
}

export async function unreadChatCount(db: AppDatabase, userId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chatMessages)
    .where(
      and(eq(chatMessages.userId, userId), eq(chatMessages.role, "sifra"), eq(chatMessages.readByMember, false)),
    );
  return Number(row?.count ?? 0);
}

async function latestMessage(db: AppDatabase, userId: string) {
  const [row] = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.userId, userId))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(1);
  return row ?? null;
}

export async function listOwnChat(
  db: AppDatabase,
  userId: string,
  options: { cursor?: string | null; markRead?: boolean },
) {
  await assertChatRate(db, userId, "get");
  let rows: ChatRow[];
  if (options.cursor) {
    const [cursor] = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, options.cursor), eq(chatMessages.userId, userId)))
      .limit(1);
    if (!cursor) throw new HttpError(404, "Message not found.");
    rows = await db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.userId, userId),
          or(
            gt(chatMessages.createdAt, cursor.createdAt),
            and(eq(chatMessages.createdAt, cursor.createdAt), gt(chatMessages.id, cursor.id)),
          ),
        ),
      )
      .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));
  } else {
    rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id))
      .limit(200);
  }
  const unreadCount = await unreadChatCount(db, userId);
  if (options.markRead && unreadCount > 0) {
    await db
      .update(chatMessages)
      .set({ readByMember: true })
      .where(
        and(eq(chatMessages.userId, userId), eq(chatMessages.role, "sifra"), eq(chatMessages.readByMember, false)),
      );
  }
  const latest = await latestMessage(db, userId);
  const grouped = await filesByMessage(db, rows);
  return {
    messages: rows.map((row) => toChatMessage(row, grouped.get(row.id) ?? [])),
    unreadCount: options.markRead ? 0 : unreadCount,
    waiting: latest?.role === "member",
  };
}

function cleanChatBody(value: string, allowEmpty: boolean, maxLength = 20_000) {
  const text = value.replace(/\u0000/g, "").trim();
  if (!text && allowEmpty) return "";
  if (text.length < 1 || text.length > maxLength) {
    throw new HttpError(400, `Write a message up to ${maxLength.toLocaleString("en-US")} characters, or attach a file.`);
  }
  return text;
}

export async function postMemberChat(
  db: AppDatabase,
  userId: string,
  input: { body: string; uploadId?: string | null; uploadIds?: string[] | null },
) {
  await assertChatRate(db, userId, "post");
  const ids = [...new Set([...(input.uploadIds ?? []), input.uploadId].filter((id): id is string => Boolean(id?.trim())))];
  if (ids.length > MAX_FILES_PER_MESSAGE) {
    throw new HttpError(400, `Attach up to ${MAX_FILES_PER_MESSAGE} files.`);
  }
  const body = cleanChatBody(input.body ?? "", ids.length > 0);
  const staged = ids.length
    ? await db
        .select()
        .from(stagedUploads)
        .where(and(eq(stagedUploads.userId, userId), inArray(stagedUploads.id, ids)))
    : [];
  if (staged.length !== ids.length) throw new HttpError(400, "One of those files is missing. Upload it again.");
  const byId = new Map(staged.map((file) => [file.id, file]));
  const ordered = ids.map((id) => byId.get(id)!);
  const id = randomUUID();
  const now = new Date();
  const views: ChatAttachmentView[] = [];
  await db.transaction(async (tx) => {
    await tx.insert(chatMessages).values({
      id,
      userId,
      role: "member",
      body,
      readByMember: true,
      readBySifra: false,
      createdAt: now,
    });
    if (ordered.length) {
      const records = ordered.map((file) => {
        const attachmentId = randomUUID();
        views.push({
          id: attachmentId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        return {
          id: attachmentId,
          messageId: id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          storageKey: file.storageKey,
          createdAt: now,
        };
      });
      await tx.insert(chatAttachments).values(records);
      await tx.delete(stagedUploads).where(inArray(stagedUploads.id, ids));
    }
  });
  const [saved] = await db.select().from(chatMessages).where(eq(chatMessages.id, id)).limit(1);
  if (!saved) throw new HttpError(500, "Something went wrong.");
  return toChatMessage(saved, views);
}

async function fileFromAttachment(db: AppDatabase, attachmentId: string, userId?: string) {
  const filters = [eq(chatAttachments.id, attachmentId)];
  if (userId) filters.push(eq(chatMessages.userId, userId));
  const [linked] = await db
    .select({
      storageKey: chatAttachments.storageKey,
      fileName: chatAttachments.fileName,
      mimeType: chatAttachments.mimeType,
    })
    .from(chatAttachments)
    .innerJoin(chatMessages, eq(chatMessages.id, chatAttachments.messageId))
    .where(and(...filters))
    .limit(1);
  if (linked) return linked;
  const legacyFilters = [eq(chatMessages.id, attachmentId)];
  if (userId) legacyFilters.push(eq(chatMessages.userId, userId));
  const [legacy] = await db
    .select()
    .from(chatMessages)
    .where(and(...legacyFilters))
    .limit(1);
  if (!legacy?.storageKey || !legacy.fileName || !legacy.mimeType) return null;
  return { storageKey: legacy.storageKey, fileName: legacy.fileName, mimeType: legacy.mimeType };
}

export async function getOwnChatFile(db: AppDatabase, userId: string, attachmentId: string) {
  return fileFromAttachment(db, attachmentId, userId);
}

export async function getAnyChatFile(db: AppDatabase, attachmentId: string) {
  return fileFromAttachment(db, attachmentId);
}

export async function listPendingChats(
  db: AppDatabase,
  downloadPath: (messageId: string) => string,
) {
  const unanswered = await db
    .select({ userId: chatMessages.userId })
    .from(chatMessages)
    .where(and(eq(chatMessages.role, "member"), eq(chatMessages.readBySifra, false)));
  const userIds = [...new Set(unanswered.map((row) => row.userId))];
  const chats = [];
  for (const userId of userIds) {
    const [user] = await db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) continue;
    const recent = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(20);
    recent.reverse();
    const grouped = await filesByMessage(db, recent);
    chats.push({
      userId: user.id,
      displayName: user.displayName,
      messages: recent.map((row) => {
        const view = toChatMessage(row, grouped.get(row.id) ?? []);
        return {
          ...view,
          unanswered: row.role === "member" && !row.readBySifra,
          attachments: view.attachments.map((file) => ({
            ...file,
            downloadUrl: downloadPath(file.id),
          })),
        };
      }),
    });
  }
  return chats;
}

export async function postSifraChat(
  db: AppDatabase,
  userId: string,
  input: {
    body: string;
    files?: StoredFile[];
    /** Only member messages sent at or before this time are marked answered. */
    answeredUpTo?: Date;
    maxLength?: number;
  },
) {
  const files = input.files ?? [];
  if (files.length > MAX_FILES_PER_MESSAGE) {
    throw new HttpError(400, `Attach up to ${MAX_FILES_PER_MESSAGE} files.`);
  }
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new HttpError(404, "Account not found.");
  const body = cleanChatBody(input.body, files.length > 0, input.maxLength);
  const id = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(chatMessages).values({
      id,
      userId,
      role: "sifra",
      body,
      readByMember: false,
      readBySifra: true,
      createdAt: now,
    });
    if (files.length) {
      await tx.insert(chatAttachments).values(
        files.map((file) => ({
          id: randomUUID(),
          messageId: id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          storageKey: file.storageKey,
          createdAt: now,
        })),
      );
    }
    await tx
      .update(chatMessages)
      .set({ readBySifra: true })
      .where(
        and(
          eq(chatMessages.userId, userId),
          eq(chatMessages.role, "member"),
          eq(chatMessages.readBySifra, false),
          ...(input.answeredUpTo ? [lte(chatMessages.createdAt, input.answeredUpTo)] : []),
        ),
      );
  });
  return { messageId: id };
}

export type BotChatHistoryOptions = {
  limit?: number;
  before?: string | null;
  since?: Date | null;
};

/**
 * Read-only chat history for the bot. Unlike listPendingChats this does not depend on
 * readBySifra, so messages and their attachments stay reachable after sifra has replied.
 * Returns messages oldest-first, the newest `limit` that match the filters.
 */
export async function listBotChatHistory(
  db: AppDatabase,
  userId: string,
  options: BotChatHistoryOptions,
  downloadPath: (attachmentId: string) => string,
) {
  const [user] = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new HttpError(404, "Account not found.");
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const filters = [eq(chatMessages.userId, userId)];
  if (options.before) {
    const [cursor] = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, options.before), eq(chatMessages.userId, userId)))
      .limit(1);
    if (!cursor) throw new HttpError(404, "Message not found.");
    filters.push(
      or(
        lt(chatMessages.createdAt, cursor.createdAt),
        and(eq(chatMessages.createdAt, cursor.createdAt), lt(chatMessages.id, cursor.id)),
      )!,
    );
  }
  if (options.since) filters.push(gte(chatMessages.createdAt, options.since));
  const rows = await db
    .select()
    .from(chatMessages)
    .where(and(...filters))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const grouped = await filesByMessage(db, page);
  return {
    userId: user.id,
    displayName: user.displayName,
    hasMore,
    nextBefore: hasMore && page.length ? page[0].id : null,
    messages: page.map((row) => {
      const view = toChatMessage(row, grouped.get(row.id) ?? []);
      return {
        ...view,
        unanswered: row.role === "member" && !row.readBySifra,
        attachments: view.attachments.map((file) => ({
          ...file,
          downloadUrl: downloadPath(file.id),
        })),
      };
    }),
  };
}

/** Members with chat activity, newest first (read-only, for finding a userId after replying). */
export async function listRecentChats(db: AppDatabase, options: { since?: Date | null; limit?: number }) {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const filters = options.since ? [gte(chatMessages.createdAt, options.since)] : [];
  const rows = await db
    .select({
      userId: chatMessages.userId,
      displayName: users.displayName,
      lastMessageAt: sql<Date>`max(${chatMessages.createdAt})`,
      messageCount: sql<number>`count(*)::int`,
      unansweredCount: sql<number>`count(*) filter (where ${chatMessages.role} = 'member' and ${chatMessages.readBySifra} = false)::int`,
    })
    .from(chatMessages)
    .innerJoin(users, eq(users.id, chatMessages.userId))
    .where(filters.length ? and(...filters) : undefined)
    .groupBy(chatMessages.userId, users.displayName)
    .orderBy(desc(sql`max(${chatMessages.createdAt})`))
    .limit(limit);
  return rows.map((row) => ({
    userId: row.userId,
    displayName: row.displayName,
    lastMessageAt: new Date(row.lastMessageAt).toISOString(),
    messageCount: Number(row.messageCount),
    unansweredCount: Number(row.unansweredCount),
  }));
}
