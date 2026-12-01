import { after } from "next/server";

import { runGrokReply, type ReplyEvent } from "@/lib/assistant/reply";
import { getAssistantConfig } from "@/lib/assistant/settings";
import { assertChatRate } from "@/lib/chat";
import { HttpError } from "@/lib/errors";
import { requireMutation, route } from "@/lib/http";

// Long drafts can take a few minutes, especially with reasoning models.
export const maxDuration = 300;

/**
 * Streams Grok's reply to the member's latest message as NDJSON events:
 * {"t":"thinking"} · {"t":"delta","v":"…"} · {"t":"done","message":{…}} · {"t":"skipped"} · {"t":"error","error":"…","kind":"…"}
 * The reply is saved to the thread even if the browser disconnects mid-stream.
 */
export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  const config = await getAssistantConfig(db);
  if (config.active !== "grok") {
    throw new HttpError(409, "Grok replies are turned off. An admin can turn them on in Admin → Assistant settings.");
  }
  await assertChatRate(db, user.id, "reply");

  const encoder = new TextEncoder();
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  let open = true;
  const emit = (event: ReplyEvent) => {
    if (!open) return;
    writer.write(encoder.encode(`${JSON.stringify(event)}\n`)).catch(() => {
      open = false;
    });
  };
  // Keep the browser connection warm while the model reasons before its first token.
  const heartbeat = setInterval(() => {
    if (!open) return;
    writer.write(encoder.encode("\n")).catch(() => {
      open = false;
    });
  }, 10_000);
  const job = runGrokReply(db, { id: user.id, displayName: user.displayName }, config, emit).finally(() => {
    clearInterval(heartbeat);
    open = false;
    writer.close().catch(() => undefined);
  });
  after(job);

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
});
