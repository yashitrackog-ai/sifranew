import { relations, sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["ADMIN", "MEMBER"]);
export const caseStatus = pgEnum("case_status", [
  "SUBMITTED",
  "IN_PROGRESS",
  "COMPLETED",
  "REVISION_REQUESTED",
]);
export const messageAuthor = pgEnum("message_author", ["MEMBER", "SIFRA"]);
export const chatRole = pgEnum("chat_role", ["member", "sifra"]);

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    loginId: text("login_id").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    role: userRole("role").notNull().default("MEMBER"),
    disabled: boolean("disabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("users_login_id_unique").on(table.loginId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    csrfToken: text("csrf_token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
  ],
);

export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: text("id").primaryKey(),
    bucket: text("bucket").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("login_attempts_bucket_created_idx").on(table.bucket, table.createdAt)],
);

export const caseRecords = pgTable(
  "cases",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    caseName: text("case_name").notNull(),
    party: text("party").notNull(),
    court: text("court").notNull(),
    status: caseStatus("status").notNull().default("SUBMITTED"),
    memberUnread: boolean("member_unread").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("cases_owner_id_idx").on(table.ownerId),
    index("cases_owner_updated_idx").on(table.ownerId, table.updatedAt),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    caseId: text("case_id")
      .notNull()
      .references(() => caseRecords.id, { onDelete: "cascade" }),
    author: messageAuthor("author").notNull(),
    body: text("body").notNull(),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("messages_case_id_idx").on(table.caseId),
    index("messages_unhandled_idx")
      .on(table.caseId)
      .where(sql`${table.author} = 'MEMBER' AND ${table.handledAt} IS NULL`),
  ],
);

export const attachments = pgTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("attachments_message_id_idx").on(table.messageId)],
);

export const stagedUploads = pgTable(
  "staged_uploads",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("staged_uploads_user_id_idx").on(table.userId),
    uniqueIndex("staged_uploads_storage_key_unique").on(table.storageKey),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: chatRole("role").notNull(),
    body: text("body").notNull(),
    fileName: text("file_name"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    storageKey: text("storage_key"),
    readByMember: boolean("read_by_member").notNull().default(false),
    readBySifra: boolean("read_by_sifra").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("chat_messages_user_created_idx").on(table.userId, table.createdAt),
    index("chat_messages_unanswered_idx")
      .on(table.userId)
      .where(sql`${table.role} = 'member' AND ${table.readBySifra} = false`),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  cases: many(caseRecords),
  chatMessages: many(chatMessages),
}));

export const chatAttachments = pgTable(
  "chat_attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    /** Plain text pulled from a PDF or DOCX the first time Grok reads it. */
    extractedText: text("extracted_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("chat_attachments_message_id_idx").on(table.messageId)],
);

/** Small key/value store for desk-wide settings (assistant mode, model, prompt, encrypted xAI key). */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const chatMessagesRelations = relations(chatMessages, ({ one, many }) => ({
  user: one(users, { fields: [chatMessages.userId], references: [users.id] }),
  attachments: many(chatAttachments),
}));

export const chatAttachmentsRelations = relations(chatAttachments, ({ one }) => ({
  message: one(chatMessages, { fields: [chatAttachments.messageId], references: [chatMessages.id] }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const caseRecordsRelations = relations(caseRecords, ({ one, many }) => ({
  owner: one(users, { fields: [caseRecords.ownerId], references: [users.id] }),
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  case: one(caseRecords, { fields: [messages.caseId], references: [caseRecords.id] }),
  attachments: many(attachments),
}));

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  message: one(messages, { fields: [attachments.messageId], references: [messages.id] }),
}));

export const schema = {
  users,
  sessions,
  loginAttempts,
  caseRecords,
  messages,
  attachments,
  stagedUploads,
  chatMessages,
  chatAttachments,
  appSettings,
  usersRelations,
  sessionsRelations,
  caseRecordsRelations,
  messagesRelations,
  attachmentsRelations,
  chatMessagesRelations,
  chatAttachmentsRelations,
};
