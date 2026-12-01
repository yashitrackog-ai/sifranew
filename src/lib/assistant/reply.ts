import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";

import type { AppDatabase } from "@/db";
import { chatAttachments, chatMessages } from "@/db/schema";
import { extractDocumentText, isReadableDocument, VISION_TYPES } from "@/lib/assistant/documents";
import type { AssistantConfig } from "@/lib/assistant/settings";
import { streamChatCompletion, XaiError, type XaiContentPart, type XaiMessage } from "@/lib/assistant/xai";
import { postSifraChat, toChatMessage, type ChatMessageView } from "@/lib/chat";
import { readStored } from "@/lib/storage";

/** How much of the thread Grok sees. Older turns are dropped first. */
const HISTORY_MESSAGES = 40;
const HISTORY_CHAR_BUDGET = 600_000;
const FILE_CHAR_LIMIT = 80_000;
const IMAGE_BYTES_LIMIT = 10 * 1024 * 1024;
const MAX_IMAGES = 8;
const UNREADABLE_MARK = "\u0000none";

type ChatRow = typeof chatMessages.$inferSelect;
type FileRef = {
  attachmentId: string | null;
  fileName: string;
  mimeType: string;
  storageKey: string;
  extractedText: string | null;
};

export type ReplyEvent =
  | { t: "thinking" }
  | { t: "delta"; v: string }
  | { t: "done"; message: ChatMessageView }
  | { t: "skipped" }
  | { t: "error"; error: string; kind: string };

function istDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    weekday: "long",
  }).format(now);
}

async function documentText(db: AppDatabase, file: FileRef) {
  if (file.extractedText != null) return file.extractedText === UNREADABLE_MARK ? "" : file.extractedText;
  let text = "";
  try {
    text = await extractDocumentText(await readStored(file.storageKey), file.mimeType, file.fileName);
  } catch (error) {
    console.error("could not read attachment for Grok", error instanceof Error ? error.message : "error");
    return null;
  }
  if (file.attachmentId) {
    await db
      .update(chatAttachments)
      .set({ extractedText: text || UNREADABLE_MARK })
      .where(eq(chatAttachments.id, file.attachmentId));
  }
  return text;
}

async function filesFor(db: AppDatabase, rows: ChatRow[]) {
  const ids = rows.map((row) => row.id);
  const linked = ids.length
    ? await db.select().from(chatAttachments).where(inArray(chatAttachments.messageId, ids)).orderBy(asc(chatAttachments.createdAt))
    : [];
  const map = new Map<string, FileRef[]>();
  for (const row of rows) {
    const list: FileRef[] = [];
    if (row.storageKey && row.fileName && row.mimeType && !linked.some((file) => file.id === row.id)) {
      list.push({ attachmentId: null, fileName: row.fileName, mimeType: row.mimeType, storageKey: row.storageKey, extractedText: null });
    }
    for (const file of linked.filter((item) => item.messageId === row.id)) {
      list.push({
        attachmentId: file.id,
        fileName: file.fileName,
        mimeType: file.mimeType,
        storageKey: file.storageKey,
        extractedText: file.extractedText,
      });
    }
    map.set(row.id, list);
  }
  return map;
}

/** Builds the xAI message list: system prompt, then the member's own thread, oldest first. */
export async function buildConversation(
  db: AppDatabase,
  user: { id: string; displayName: string },
  config: Pick<AssistantConfig, "systemPrompt">,
) {
  const recent = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.userId, user.id))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(HISTORY_MESSAGES);
  recent.reverse();
  const lastMember = [...recent].reverse().find((row) => row.role === "member") ?? null;
  // Images are only sent for the turn being answered, to keep long threads affordable.
  const lastSifraIndex = recent.map((row) => row.role).lastIndexOf("sifra");
  const pendingIds = new Set(recent.slice(lastSifraIndex + 1).map((row) => row.id));
  const files = await filesFor(db, recent);

  const turns: XaiMessage[] = [];
  let images = 0;
  for (const row of recent) {
    if (row.role === "sifra") {
      turns.push({ role: "assistant", content: row.body || "(sent a file)" });
      continue;
    }
    const parts: XaiContentPart[] = [];
    let text = row.body;
    for (const file of files.get(row.id) ?? []) {
      if (isReadableDocument(file.mimeType, file.fileName)) {
        const body = await documentText(db, file);
        if (body == null) {
          text += `\n\n[Attached file "${file.fileName}" could not be opened.]`;
        } else if (!body) {
          text += `\n\n[Attached file "${file.fileName}" has no text layer (it may be a scan). Ask the member to paste the relevant text or send it as images.]`;
        } else {
          const clipped = body.length > FILE_CHAR_LIMIT ? `${body.slice(0, FILE_CHAR_LIMIT)}\n[… file truncated …]` : body;
          text += `\n\n<attached_file name="${file.fileName.replace(/"/g, "'")}">\n${clipped}\n</attached_file>`;
        }
      } else if (VISION_TYPES.has(file.mimeType) && pendingIds.has(row.id) && images < MAX_IMAGES) {
        try {
          const bytes = await readStored(file.storageKey);
          if (bytes.length <= IMAGE_BYTES_LIMIT) {
            parts.push({ type: "image_url", image_url: { url: `data:${file.mimeType};base64,${bytes.toString("base64")}`, detail: "high" } });
            images += 1;
            text += `\n\n[Image attached: ${file.fileName}]`;
          } else {
            text += `\n\n[Image "${file.fileName}" is too large to read.]`;
          }
        } catch {
          text += `\n\n[Image "${file.fileName}" could not be opened.]`;
        }
      } else {
        text += `\n\n[Attached file: ${file.fileName}${VISION_TYPES.has(file.mimeType) ? " (image from an earlier message)" : ""}]`;
      }
    }
    const trimmed = text.trim() || "(sent attachments)";
    turns.push({ role: "user", content: parts.length ? [{ type: "text", text: trimmed }, ...parts] : trimmed });
  }

  // Drop the oldest turns until the text fits the budget, always keeping the newest one.
  const size = (message: XaiMessage) =>
    typeof message.content === "string" ? message.content.length : message.content.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : 2_000), 0);
  let total = turns.reduce((sum, message) => sum + size(message), 0);
  while (turns.length > 1 && total > HISTORY_CHAR_BUDGET) {
    total -= size(turns.shift()!);
  }
  while (turns.length > 1 && turns[0].role === "assistant") turns.shift();

  const system = `${config.systemPrompt}\n\n---\nToday is ${istDate()} (India Standard Time). You are speaking with ${user.displayName}, a member of the office.`;
  return { messages: [{ role: "system", content: system } as XaiMessage, ...turns], lastMember };
}

const running = new Map<string, Promise<void>>();

/**
 * Generates and saves a Grok reply to the member's latest unanswered message.
 * Events are pushed to `emit` as they arrive; saving does not depend on the browser staying connected.
 */
export async function runGrokReply(
  db: AppDatabase,
  user: { id: string; displayName: string },
  config: AssistantConfig,
  emit: (event: ReplyEvent) => void,
) {
  if (!config.apiKey) {
    emit({ t: "error", error: "No xAI API key is configured. An admin can add one in Admin → Assistant settings.", kind: "invalid_key" });
    return;
  }
  const previous = running.get(user.id);
  if (previous) await previous.catch(() => undefined);
  let release: () => void = () => undefined;
  running.set(user.id, new Promise<void>((resolve) => (release = resolve)));
  try {
    const { messages, lastMember } = await buildConversation(db, user, config);
    const [newest] = await db
      .select({ role: chatMessages.role })
      .from(chatMessages)
      .where(eq(chatMessages.userId, user.id))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(1);
    if (!lastMember || newest?.role !== "member") {
      emit({ t: "skipped" });
      return;
    }
    let body = "";
    let finish: string | null = null;
    let thinking = false;
    for await (const event of streamChatCompletion({
      apiKey: config.apiKey,
      model: config.model,
      messages,
      signal: AbortSignal.timeout(285_000),
    })) {
      if (event.type === "reasoning" && !thinking && !body) {
        thinking = true;
        emit({ t: "thinking" });
      } else if (event.type === "content") {
        body += event.text;
        emit({ t: "delta", v: event.text });
      } else if (event.type === "finish") {
        finish = event.reason;
      }
    }
    body = body.trim();
    if (!body) throw new XaiError("bad_request", "Grok returned an empty reply. Try rephrasing the request.");
    if (finish === "length") {
      body += '\n\n_[The reply hit the model\'s length limit. Send "continue" for the rest.]_';
    }
    // If another tab already answered this message, do not post a second reply.
    const [answered] = await db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.userId, user.id), eq(chatMessages.role, "sifra"), gt(chatMessages.createdAt, lastMember.createdAt)))
      .limit(1);
    if (answered) {
      emit({ t: "skipped" });
      return;
    }
    const { messageId } = await postSifraChat(db, user.id, { body, answeredUpTo: lastMember.createdAt, maxLength: 200_000 });
    const [saved] = await db.select().from(chatMessages).where(eq(chatMessages.id, messageId)).limit(1);
    emit({ t: "done", message: toChatMessage(saved!) });
  } catch (error) {
    if (error instanceof XaiError) {
      console.error("grok reply failed", error.kind, error.status);
      emit({ t: "error", error: error.message, kind: error.kind });
    } else {
      console.error("grok reply failed", error instanceof Error ? error.message : "error");
      emit({ t: "error", error: "Something went wrong while drafting the reply. Try again.", kind: "internal" });
    }
  } finally {
    release();
    running.delete(user.id);
  }
}
