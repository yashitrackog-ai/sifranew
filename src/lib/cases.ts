import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";

import type { AppDatabase } from "@/db";
import { attachments, caseRecords, messages, stagedUploads } from "@/db/schema";
import { MAX_FILES_PER_MESSAGE } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { deleteStored } from "@/lib/storage";
import type { CaseDetail, CaseStatus, CaseSummary, MessageView } from "@/lib/types";
import type { WebhookEventName } from "@/lib/webhook";

function cleanLine(value: string, label: string, max: number) {
  const text = value.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (text.length < 1 || text.length > max) {
    throw new HttpError(400, `${label} must be 1 to ${max} characters.`);
  }
  return text;
}

export function cleanCaseFields(input: { caseName: string; party: string; court: string; instructions: string }) {
  return {
    caseName: cleanLine(input.caseName, "Case name", 160),
    party: cleanLine(input.party, "Party", 160),
    court: cleanLine(input.court, "Court", 160),
    instructions: cleanMessage(input.instructions),
  };
}

export function cleanMessage(value: string) {
  const text = value.replace(/\u0000/g, "").trim();
  if (text.length < 1 || text.length > 20_000) {
    throw new HttpError(400, "Write a message between 1 and 20,000 characters.");
  }
  return text;
}

function summary(row: typeof caseRecords.$inferSelect): CaseSummary {
  return {
    id: row.id,
    caseName: row.caseName,
    party: row.party,
    court: row.court,
    status: row.status,
    memberUnread: row.memberUnread,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type MessageRow = {
  id: string;
  author: "MEMBER" | "SIFRA";
  body: string;
  createdAt: Date;
  attachments: {
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }[];
};

function messageView(message: MessageRow): MessageView {
  return {
    id: message.id,
    author: message.author,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    attachments: message.attachments.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    })),
  };
}

async function ownedStaged(db: AppDatabase, userId: string, uploadIds: string[]) {
  const ids = [...new Set(uploadIds)];
  if (ids.length > MAX_FILES_PER_MESSAGE) {
    throw new HttpError(400, `Attach up to ${MAX_FILES_PER_MESSAGE} files.`);
  }
  if (ids.length === 0) return [];
  const rows = await db
    .select()
    .from(stagedUploads)
    .where(and(eq(stagedUploads.userId, userId), inArray(stagedUploads.id, ids)));
  if (rows.length !== ids.length) {
    throw new HttpError(400, "One of those files is missing. Upload it again.");
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)!);
}

export async function listOwnCases(db: AppDatabase, userId: string) {
  const rows = await db
    .select()
    .from(caseRecords)
    .where(eq(caseRecords.ownerId, userId))
    .orderBy(desc(caseRecords.updatedAt));
  return rows.map(summary);
}

export async function getOwnCase(db: AppDatabase, userId: string, caseId: string): Promise<CaseDetail | null> {
  const row = await db.query.caseRecords.findFirst({
    where: and(eq(caseRecords.id, caseId), eq(caseRecords.ownerId, userId)),
    with: {
      messages: {
        orderBy: (table, { asc }) => [asc(table.createdAt)],
        with: { attachments: true },
      },
    },
  });
  if (!row) return null;
  return {
    ...summary(row),
    messages: row.messages.map(messageView),
  };
}

export async function createCaseForUser(
  db: AppDatabase,
  userId: string,
  input: { caseName: string; party: string; court: string; instructions: string; uploadIds: string[] },
) {
  const fields = cleanCaseFields(input);
  const staged = await ownedStaged(db, userId, input.uploadIds);
  const caseId = randomUUID();
  const messageId = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(caseRecords).values({
      id: caseId,
      ownerId: userId,
      caseName: fields.caseName,
      party: fields.party,
      court: fields.court,
      status: "SUBMITTED",
      memberUnread: false,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(messages).values({
      id: messageId,
      caseId,
      author: "MEMBER",
      body: fields.instructions,
      createdAt: now,
    });
    if (staged.length) {
      await tx.insert(attachments).values(
        staged.map((file) => ({
          id: randomUUID(),
          messageId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          storageKey: file.storageKey,
          createdAt: now,
        })),
      );
      await tx.delete(stagedUploads).where(
        inArray(
          stagedUploads.id,
          staged.map((file) => file.id),
        ),
      );
    }
  });
  return { caseId, messageId, event: "submission" as const };
}

export async function addMemberMessage(
  db: AppDatabase,
  userId: string,
  caseId: string,
  input: { body: string; uploadIds: string[] },
) {
  const existing = await db.query.caseRecords.findFirst({
    where: and(eq(caseRecords.id, caseId), eq(caseRecords.ownerId, userId)),
    with: { messages: true },
  });
  if (!existing) throw new HttpError(404, "Case not found.");
  const body = cleanMessage(input.body);
  const staged = await ownedStaged(db, userId, input.uploadIds);
  const messageId = randomUUID();
  const now = new Date();
  const nextStatus: CaseStatus = existing.status === "SUBMITTED" ? "SUBMITTED" : "REVISION_REQUESTED";
  const event: WebhookEventName = existing.status === "SUBMITTED" ? "submission" : "revision";
  await db.transaction(async (tx) => {
    await tx.insert(messages).values({
      id: messageId,
      caseId,
      author: "MEMBER",
      body,
      createdAt: now,
    });
    if (staged.length) {
      await tx.insert(attachments).values(
        staged.map((file) => ({
          id: randomUUID(),
          messageId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          storageKey: file.storageKey,
          createdAt: now,
        })),
      );
      await tx.delete(stagedUploads).where(
        inArray(
          stagedUploads.id,
          staged.map((file) => file.id),
        ),
      );
    }
    await tx
      .update(caseRecords)
      .set({ status: nextStatus, memberUnread: false, updatedAt: now })
      .where(and(eq(caseRecords.id, caseId), eq(caseRecords.ownerId, userId)));
  });
  return { messageId, event };
}

export async function markCaseRead(db: AppDatabase, userId: string, caseId: string) {
  const existing = await db.query.caseRecords.findFirst({
    where: and(eq(caseRecords.id, caseId), eq(caseRecords.ownerId, userId)),
  });
  if (!existing) throw new HttpError(404, "Case not found.");
  await db
    .update(caseRecords)
    .set({ memberUnread: false })
    .where(and(eq(caseRecords.id, caseId), eq(caseRecords.ownerId, userId)));
}

export async function getOwnAttachment(db: AppDatabase, userId: string, attachmentId: string) {
  const [row] = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      mimeType: attachments.mimeType,
      sizeBytes: attachments.sizeBytes,
      storageKey: attachments.storageKey,
      ownerId: caseRecords.ownerId,
    })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .innerJoin(caseRecords, eq(caseRecords.id, messages.caseId))
    .where(and(eq(attachments.id, attachmentId), eq(caseRecords.ownerId, userId)))
    .limit(1);
  return row ?? null;
}

export async function getAnyAttachment(db: AppDatabase, attachmentId: string) {
  const [row] = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      mimeType: attachments.mimeType,
      sizeBytes: attachments.sizeBytes,
      storageKey: attachments.storageKey,
    })
    .from(attachments)
    .where(eq(attachments.id, attachmentId))
    .limit(1);
  return row ?? null;
}

export async function stageUpload(
  db: AppDatabase,
  userId: string,
  file: { fileName: string; mimeType: string; sizeBytes: number; storageKey: string },
) {
  await db
    .delete(stagedUploads)
    .where(lt(stagedUploads.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));
  const id = randomUUID();
  await db.insert(stagedUploads).values({
    id,
    userId,
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    storageKey: file.storageKey,
    createdAt: new Date(),
  });
  return { id, fileName: file.fileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes };
}

export async function deleteOwnStaged(db: AppDatabase, userId: string, uploadId: string) {
  const [row] = await db
    .select()
    .from(stagedUploads)
    .where(and(eq(stagedUploads.id, uploadId), eq(stagedUploads.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "File not found.");
  await db.delete(stagedUploads).where(eq(stagedUploads.id, row.id));
  await deleteStored(row.storageKey);
}

export async function listPendingWork(
  db: AppDatabase,
  downloadPath: (attachmentId: string) => string,
) {
  const pending = await db.query.messages.findMany({
    where: and(eq(messages.author, "MEMBER"), isNull(messages.handledAt)),
    orderBy: (table, { asc }) => [asc(table.createdAt)],
    with: {
      attachments: true,
      case: true,
    },
  });

  const grouped = new Map<
    string,
    {
      caseId: string;
      memberId: string;
      caseName: string;
      party: string;
      court: string;
      status: CaseStatus;
      updatedAt: string;
      pendingMessages: {
        id: string;
        body: string;
        createdAt: string;
        attachments: {
          id: string;
          fileName: string;
          mimeType: string;
          sizeBytes: number;
          downloadUrl: string;
        }[];
      }[];
    }
  >();

  for (const message of pending) {
    if (!message.case) continue;
    let item = grouped.get(message.caseId);
    if (!item) {
      item = {
        caseId: message.case.id,
        memberId: message.case.ownerId,
        caseName: message.case.caseName,
        party: message.case.party,
        court: message.case.court,
        status: message.case.status,
        updatedAt: message.case.updatedAt.toISOString(),
        pendingMessages: [],
      };
      grouped.set(message.caseId, item);
    }
    item.pendingMessages.push({
      id: message.id,
      body: message.body,
      createdAt: message.createdAt.toISOString(),
      attachments: message.attachments.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        downloadUrl: downloadPath(file.id),
      })),
    });
  }

  return [...grouped.values()];
}

export async function markCaseInProgress(db: AppDatabase, caseId: string) {
  const existing = await db.query.caseRecords.findFirst({ where: eq(caseRecords.id, caseId) });
  if (!existing) throw new HttpError(404, "Case not found.");
  const pending = await db.query.messages.findFirst({
    where: and(eq(messages.caseId, caseId), eq(messages.author, "MEMBER"), isNull(messages.handledAt)),
  });
  if (!pending) throw new HttpError(409, "This case has no pending member message.");
  const now = new Date();
  await db
    .update(caseRecords)
    .set({ status: "IN_PROGRESS", updatedAt: now })
    .where(eq(caseRecords.id, caseId));
  return { caseId, status: "IN_PROGRESS" as const };
}

export async function postSifraReply(
  db: AppDatabase,
  caseId: string,
  input: {
    body: string;
    files: { fileName: string; mimeType: string; sizeBytes: number; storageKey: string }[];
  },
) {
  const existing = await db.query.caseRecords.findFirst({ where: eq(caseRecords.id, caseId) });
  if (!existing) throw new HttpError(404, "Case not found.");
  const body = cleanMessage(input.body);
  const messageId = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(messages).values({
      id: messageId,
      caseId,
      author: "SIFRA",
      body,
      handledAt: now,
      createdAt: now,
    });
    if (input.files.length) {
      await tx.insert(attachments).values(
        input.files.map((file) => ({
          id: randomUUID(),
          messageId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          storageKey: file.storageKey,
          createdAt: now,
        })),
      );
    }
    await tx
      .update(messages)
      .set({ handledAt: now })
      .where(and(eq(messages.caseId, caseId), eq(messages.author, "MEMBER"), isNull(messages.handledAt)));
    await tx
      .update(caseRecords)
      .set({ status: "COMPLETED", memberUnread: true, updatedAt: now })
      .where(eq(caseRecords.id, caseId));
  });
  return { messageId, status: "COMPLETED" as const };
}
