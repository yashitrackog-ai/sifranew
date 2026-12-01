import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { useTestDatabase, type AppDatabase } from "@/db";
import { appSettings, chatMessages, users } from "@/db/schema";
import { createTestDatabase } from "@/db/test-db";
import { DEFAULT_LEGAL_SYSTEM_PROMPT } from "@/lib/assistant/legal-prompt";
import { buildConversation, runGrokReply, type ReplyEvent } from "@/lib/assistant/reply";
import { DEFAULT_XAI_MODEL, getAssistantConfig, publicAssistantConfig, updateAssistantSettings } from "@/lib/assistant/settings";
import { classifyXaiError } from "@/lib/assistant/xai";
import { postMemberChat } from "@/lib/chat";
import { openSecret, sealSecret } from "@/lib/secret-box";

const FAKE_KEY = "xai-TESTKEY0123456789abcdefghijklmnopqrstuvwxyzWXYZ";

let db: AppDatabase;
let close: (() => Promise<void>) | undefined;
const user = { id: "u-1", displayName: "Asha Advocate" };

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
  useTestDatabase(db);
  await db.insert(users).values({ id: user.id, loginId: "asha", passwordHash: "x", displayName: user.displayName });
});

afterAll(async () => {
  useTestDatabase(null);
  await close?.();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sse(chunks: object[]) {
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("secret box", () => {
  it("round-trips and rejects tampering", () => {
    const sealed = sealSecret(FAKE_KEY, "xai-api-key");
    expect(sealed).not.toContain(FAKE_KEY);
    expect(openSecret(sealed, "xai-api-key")).toBe(FAKE_KEY);
    expect(openSecret(sealed, "other-purpose")).toBeNull();
    const parts = sealed.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
    expect(openSecret(parts.join("."), "xai-api-key")).toBeNull();
  });
});

describe("xAI errors", () => {
  it("maps statuses to friendly messages", () => {
    expect(classifyXaiError(400, JSON.stringify({ code: "invalid-argument", error: "Incorrect API key provided." })).kind).toBe("invalid_key");
    expect(classifyXaiError(401, "").kind).toBe("invalid_key");
    expect(classifyXaiError(429, "slow down").kind).toBe("rate_limited");
    expect(classifyXaiError(404, "model not found").kind).toBe("bad_model");
    expect(classifyXaiError(503, "").kind).toBe("unavailable");
    expect(classifyXaiError(400, `bad thing with ${FAKE_KEY}`).message).not.toContain(FAKE_KEY);
  });
});

describe("assistant settings", () => {
  it("falls back to the env key and the webhook", async () => {
    vi.stubEnv("XAI_API_KEY", "");
    let config = await getAssistantConfig(db);
    expect(config.active).toBe("webhook");
    expect(config.keySource).toBe("none");
    expect(config.model).toBe(DEFAULT_XAI_MODEL);
    expect(config.systemPrompt).toBe(DEFAULT_LEGAL_SYSTEM_PROMPT);

    vi.stubEnv("XAI_API_KEY", "xai-ENVKEY0123456789abcdefghijk9876");
    config = await getAssistantConfig(db);
    expect(config.active).toBe("grok");
    expect(config.keySource).toBe("env");
    expect(config.keyLast4).toBe("9876");
  });

  it("stores the key encrypted and never exposes it", async () => {
    const config = await updateAssistantSettings(db, user.id, { apiKey: ` ${FAKE_KEY} `, model: "grok-4.6", systemPrompt: "Draft briefly." });
    expect(config.keySource).toBe("database");
    expect(config.apiKey).toBe(FAKE_KEY);
    const rows = await db.select().from(appSettings);
    expect(JSON.stringify(rows)).not.toContain(FAKE_KEY);
    const shown = publicAssistantConfig(config);
    expect(JSON.stringify(shown)).not.toContain(FAKE_KEY);
    expect(shown.keyLast4).toBe("WXYZ");
    expect(shown.model).toBe("grok-4.6");
    expect(shown.promptIsDefault).toBe(false);

    const reset = await updateAssistantSettings(db, user.id, { systemPrompt: null, model: null });
    expect(reset.promptIsDefault).toBe(true);
    expect(reset.model).toBe(DEFAULT_XAI_MODEL);

    const off = await updateAssistantSettings(db, user.id, { mode: "webhook" });
    expect(off.active).toBe("webhook");
    const on = await updateAssistantSettings(db, user.id, { mode: "grok" });
    expect(on.active).toBe("grok");
  });

  it("rejects junk keys", async () => {
    await expect(updateAssistantSettings(db, user.id, { apiKey: "short" })).rejects.toThrow(/xAI API key/);
  });
});

describe("Grok replies", () => {
  it("sends history with the legal prompt, streams, and saves the reply", async () => {
    await postMemberChat(db, user.id, { body: "Draft a Section 138 NI Act notice for ₹2,50,000." });
    const config = await getAssistantConfig(db);
    const built = await buildConversation(db, user, config);
    expect(built.messages[0].role).toBe("system");
    expect(String(built.messages[0].content)).toContain("Indian law");
    expect(built.messages.at(-1)).toMatchObject({ role: "user" });

    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body));
      expect(payload.model).toBe(DEFAULT_XAI_MODEL);
      expect(payload.stream).toBe(true);
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${FAKE_KEY}`);
      return sse([
        { choices: [{ delta: { reasoning_content: "thinking" } }] },
        { choices: [{ delta: { content: "LEGAL NOTICE\n\n" } }] },
        { choices: [{ delta: { content: "Under Section 138…" }, finish_reason: "stop" }] },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const events: ReplyEvent[] = [];
    await runGrokReply(db, user, config, (event) => events.push(event));
    expect(events[0]).toEqual({ t: "thinking" });
    expect(events.filter((event) => event.t === "delta").length).toBe(2);
    const done = events.at(-1);
    expect(done?.t).toBe("done");

    const rows = await db.select().from(chatMessages).where(eq(chatMessages.userId, user.id));
    const reply = rows.find((row) => row.role === "sifra");
    expect(reply?.body).toBe("LEGAL NOTICE\n\nUnder Section 138…");
    expect(rows.filter((row) => row.role === "member").every((row) => row.readBySifra)).toBe(true);

    // Nothing left to answer: a second call does not post again.
    const again: ReplyEvent[] = [];
    await runGrokReply(db, user, config, (event) => again.push(event));
    expect(again).toEqual([{ t: "skipped" }]);
  });

  it("reports a rejected key without saving anything", async () => {
    await postMemberChat(db, user.id, { body: "Now a rent agreement." });
    const config = await getAssistantConfig(db);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Incorrect API key provided." }), { status: 400 })),
    );
    const events: ReplyEvent[] = [];
    await runGrokReply(db, user, config, (event) => events.push(event));
    expect(events).toEqual([expect.objectContaining({ t: "error", kind: "invalid_key" })]);
    const rows = await db.select().from(chatMessages).where(eq(chatMessages.userId, user.id));
    expect(rows.at(-1)?.role).toBe("member");
  });
});
