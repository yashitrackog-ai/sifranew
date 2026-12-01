import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as adminCreate } from "@/app/api/admin/members/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { GET as downloadChatFile } from "@/app/api/bot/chats/attachments/[id]/route";
import { POST as chatReply } from "@/app/api/bot/chats/[userId]/reply/route";
import { GET as chatHistory } from "@/app/api/bot/chats/[userId]/messages/route";
import { GET as pendingChats } from "@/app/api/bot/chats/pending/route";
import { GET as recentChats } from "@/app/api/bot/chats/recent/route";
import { GET as readChat, POST as sendChat } from "@/app/api/chat/route";
import { GET as memberFile } from "@/app/api/chat/files/[id]/route";
import { POST as setupRoute } from "@/app/api/setup/route";
import { POST as uploadRoute } from "@/app/api/uploads/route";
import { useTestDatabase } from "@/db";
import { createTestDatabase } from "@/db/test-db";

const ctx = { params: Promise.resolve({}) };
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");

let closeDb: (() => Promise<void>) | undefined;
let dataDir = "";

function callCtx(id: string) {
  return { params: Promise.resolve({ id, userId: id }) };
}

function request(
  pathname: string,
  init: {
    method?: string;
    cookie?: string;
    csrf?: string;
    json?: unknown;
    form?: FormData;
    bearer?: string;
    ip?: string;
  } = {},
) {
  const headers = new Headers();
  headers.set("origin", "http://localhost");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.csrf) headers.set("x-csrf-token", init.csrf);
  if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
  if (init.ip) headers.set("x-forwarded-for", init.ip);
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  return new NextRequest(`http://localhost${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body,
  });
}

async function read<T>(response: Response) {
  return (await response.json()) as T;
}

async function loginAs(loginId: string, password: string, ip: string) {
  const response = await loginRoute(
    request("/api/auth/login", { method: "POST", json: { loginId, password }, ip }),
    ctx,
  );
  const body = await read<{ csrfToken?: string; user?: { id: string } }>(response);
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith("sifra_session="))
    ?.split(";")[0];
  return { status: response.status, body, cookie: cookie ?? "" };
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "sifra-chat-"));
  process.env.DATA_DIR = dataDir;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.SIFRA_WEBHOOK_URL;
  const testDb = await createTestDatabase();
  closeDb = testDb.close;
  useTestDatabase(testDb.db);
  const setup = await setupRoute(
    request("/api/setup", {
      method: "POST",
      bearer: process.env.ADMIN_SETUP_TOKEN,
      json: { loginId: "chat.admin", password: "admin-password-1", displayName: "Chat Admin" },
    }),
    ctx,
  );
  expect(setup.status).toBe(201);
});

afterAll(async () => {
  useTestDatabase(null);
  await closeDb?.();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe("private chat", () => {
  it("requires a session and CSRF, isolates threads, and accepts a bot reply", async () => {
    expect((await readChat(request("/api/chat"), ctx)).status).toBe(401);

    const admin = await loginAs("chat.admin", "admin-password-1", "198.51.100.120");
    const adaCreated = await adminCreate(
      request("/api/admin/members", {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.body.csrfToken,
        json: { loginId: "chat.ada", password: "ada-password-1", displayName: "Chat Ada", role: "MEMBER" },
      }),
      ctx,
    );
    expect(adaCreated.status).toBe(201);
    const benCreated = await adminCreate(
      request("/api/admin/members", {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.body.csrfToken,
        json: { loginId: "chat.ben", password: "ben-password-1", displayName: "Chat Ben", role: "MEMBER" },
      }),
      ctx,
    );
    expect(benCreated.status).toBe(201);
    const ada = await loginAs("chat.ada", "ada-password-1", "198.51.100.121");
    const ben = await loginAs("chat.ben", "ben-password-1", "198.51.100.122");

    const blocked = await sendChat(
      request("/api/chat", { method: "POST", cookie: ada.cookie, json: { body: "Hello" } }),
      ctx,
    );
    expect(blocked.status).toBe(403);

    const sent = await sendChat(
      request("/api/chat", {
        method: "POST",
        cookie: ada.cookie,
        csrf: ada.body.csrfToken,
        json: { body: "Hello from Ada's private chat" },
      }),
      ctx,
    );
    const sentBody = await read<{ message?: { id: string }; error?: string }>(sent);
    expect(sent.status, sentBody.error).toBe(201);

    const adaThread = await read<{ messages: { body: string }[] }>(
      await readChat(request("/api/chat", { cookie: ada.cookie }), ctx),
    );
    const benThread = await read<{ messages: { body: string }[] }>(
      await readChat(request("/api/chat", { cookie: ben.cookie }), ctx),
    );
    const adminThread = await read<{ messages: { body: string }[] }>(
      await readChat(request("/api/chat", { cookie: admin.cookie }), ctx),
    );
    expect(adaThread.messages.some((item) => item.body.includes("private chat"))).toBe(true);
    expect(benThread.messages.some((item) => item.body.includes("private chat"))).toBe(false);
    expect(adminThread.messages.some((item) => item.body.includes("private chat"))).toBe(false);

    expect((await pendingChats(request("/api/bot/chats/pending"), ctx)).status).toBe(401);
    const pending = await read<{
      chats: { userId: string; messages: { body: string; attachments: { downloadUrl?: string }[] }[] }[];
    }>(await pendingChats(request("/api/bot/chats/pending", { bearer: process.env.SIFRA_API_KEY }), ctx));
    const adaChat = pending.chats.find((item) => item.userId === ada.body.user?.id);
    expect(adaChat?.messages.some((item) => item.body.includes("private chat"))).toBe(true);
    expect(JSON.stringify(pending)).not.toContain("storageKey");
    expect(pending.chats.some((item) => item.userId === ben.body.user?.id)).toBe(false);

    const form = new FormData();
    form.set("body", "Noted. Here is a short reply.");
    form.set("file", new File([pdf], "note.pdf", { type: "application/pdf" }));
    const reply = await chatReply(
      request(`/api/bot/chats/${ada.body.user?.id}/reply`, {
        method: "POST",
        bearer: process.env.SIFRA_API_KEY,
        form,
      }),
      callCtx(ada.body.user?.id ?? ""),
    );
    expect(reply.status).toBe(201);

    const after = await read<{
      messages: { id: string; role: string; body: string; attachments: { id: string }[] }[];
      waiting: boolean;
    }>(await readChat(request("/api/chat?markRead=1", { cookie: ada.cookie }), ctx));
    const answer = after.messages.find((item) => item.role === "sifra");
    expect(answer?.body).toContain("short reply");
    expect(answer?.attachments[0]?.id).toBeTruthy();
    expect(after.waiting).toBe(false);
    const benAfter = await read<{ messages: { body: string }[] }>(
      await readChat(request("/api/chat", { cookie: ben.cookie }), ctx),
    );
    expect(benAfter.messages.some((item) => item.body.includes("short reply"))).toBe(false);
    expect(
      (await memberFile(request(`/api/chat/files/${answer?.attachments[0]?.id}`, { cookie: ada.cookie }), callCtx(answer?.attachments[0]?.id ?? ""))).status,
    ).toBe(200);
    expect(
      (await memberFile(request(`/api/chat/files/${answer?.attachments[0]?.id}`, { cookie: ben.cookie }), callCtx(answer?.attachments[0]?.id ?? ""))).status,
    ).toBe(404);
    expect(
      (
        await downloadChatFile(
          request(`/api/bot/chats/attachments/${answer?.attachments[0]?.id}`, { bearer: process.env.SIFRA_API_KEY }),
          callCtx(answer?.attachments[0]?.id ?? ""),
        )
      ).status,
    ).toBe(200);

    const stillPending = await read<{ chats: { userId: string }[] }>(
      await pendingChats(request("/api/bot/chats/pending", { bearer: process.env.SIFRA_API_KEY }), ctx),
    );
    expect(stillPending.chats.some((item) => item.userId === ada.body.user?.id)).toBe(false);

    const newer = await read<{ messages: { body: string }[] }>(
      await readChat(request(`/api/chat?cursor=${sentBody.message?.id}`, { cookie: ada.cookie }), ctx),
    );
    expect(newer.messages.some((item) => item.body.includes("private chat"))).toBe(false);
    expect(newer.messages.some((item) => item.body.includes("short reply"))).toBe(true);
  });

  it("accepts several files on one message and keeps each download private", async () => {
    const ada = await loginAs("chat.ada", "ada-password-1", "198.51.100.140");
    const ben = await loginAs("chat.ben", "ben-password-1", "198.51.100.141");
    const ids: string[] = [];
    for (const name of ["one.pdf", "two.pdf"]) {
      const form = new FormData();
      form.set("file", new File([pdf], name, { type: "application/pdf" }));
      const uploaded = await uploadRoute(
        request("/api/uploads", { method: "POST", cookie: ada.cookie, csrf: ada.body.csrfToken, form }),
        ctx,
      );
      const uploadedBody = await read<{ upload?: { id: string }; error?: string }>(uploaded);
      expect(uploaded.status, uploadedBody.error).toBe(201);
      ids.push(uploadedBody.upload?.id ?? "");
    }
    const sent = await sendChat(
      request("/api/chat", {
        method: "POST",
        cookie: ada.cookie,
        csrf: ada.body.csrfToken,
        json: { body: "Two exhibits", uploadIds: ids },
      }),
      ctx,
    );
    const sentBody = await read<{ message?: { attachments: { id: string; fileName: string }[] }; error?: string }>(sent);
    expect(sent.status, sentBody.error).toBe(201);
    expect(sentBody.message?.attachments.map((file) => file.fileName)).toEqual(["one.pdf", "two.pdf"]);

    const tooMany = await sendChat(
      request("/api/chat", {
        method: "POST",
        cookie: ada.cookie,
        csrf: ada.body.csrfToken,
        json: { body: "too many", uploadIds: Array.from({ length: 11 }, (_, index) => `missing-${index}`) },
      }),
      ctx,
    );
    expect(tooMany.status).toBe(400);

    for (const file of sentBody.message?.attachments ?? []) {
      expect((await memberFile(request(`/api/chat/files/${file.id}`, { cookie: ada.cookie }), callCtx(file.id))).status).toBe(200);
      expect((await memberFile(request(`/api/chat/files/${file.id}`, { cookie: ben.cookie }), callCtx(file.id))).status).toBe(404);
    }

    const pending = await read<{
      chats: { userId: string; messages: { body: string; attachments: { downloadUrl: string }[] }[] }[];
    }>(await pendingChats(request("/api/bot/chats/pending", { bearer: process.env.SIFRA_API_KEY }), ctx));
    const message = pending.chats
      .find((chat) => chat.userId === ada.body.user?.id)
      ?.messages.find((item) => item.body === "Two exhibits");
    expect(message?.attachments).toHaveLength(2);
    expect(message?.attachments.every((file) => file.downloadUrl.includes("/api/bot/chats/attachments/"))).toBe(true);

    const form = new FormData();
    form.set("body", "Both drafts.");
    form.append("file", new File([pdf], "draft-a.pdf", { type: "application/pdf" }));
    form.append("file", new File([pdf], "draft-b.pdf", { type: "application/pdf" }));
    const reply = await chatReply(
      request(`/api/bot/chats/${ada.body.user?.id}/reply`, { method: "POST", bearer: process.env.SIFRA_API_KEY, form }),
      callCtx(ada.body.user?.id ?? ""),
    );
    expect(reply.status).toBe(201);
    const thread = await read<{ messages: { body: string; attachments: { fileName: string }[] }[] }>(
      await readChat(request("/api/chat", { cookie: ada.cookie }), ctx),
    );
    expect(thread.messages.find((item) => item.body === "Both drafts.")?.attachments.map((file) => file.fileName)).toEqual([
      "draft-a.pdf",
      "draft-b.pdf",
    ]);

    // After the reply, pending no longer lists Ada, but the history endpoint still exposes her files.
    const adaId = ada.body.user?.id ?? "";
    expect((await chatHistory(request(`/api/bot/chats/${adaId}/messages`), callCtx(adaId))).status).toBe(401);
    const history = await read<{
      userId: string;
      messages: { body: string; role: string; unanswered: boolean; attachments: { id: string; downloadUrl: string }[] }[];
    }>(await chatHistory(request(`/api/bot/chats/${adaId}/messages?limit=10`, { bearer: process.env.SIFRA_API_KEY }), callCtx(adaId)));
    expect(history.userId).toBe(adaId);
    const exhibits = history.messages.find((item) => item.body === "Two exhibits");
    expect(exhibits?.attachments).toHaveLength(2);
    expect(exhibits?.unanswered).toBe(false);
    expect(JSON.stringify(history)).not.toContain("storageKey");
    for (const file of exhibits?.attachments ?? []) {
      const url = new URL(file.downloadUrl);
      const download = await downloadChatFile(request(`${url.pathname}${url.search}`), callCtx(file.id));
      expect(download.status).toBe(200);
    }
    const missing = await chatHistory(
      request("/api/bot/chats/nobody/messages", { bearer: process.env.SIFRA_API_KEY }),
      callCtx("nobody"),
    );
    expect(missing.status).toBe(404);
    const recent = await read<{ chats: { userId: string; unansweredCount: number }[] }>(
      await recentChats(request("/api/bot/chats/recent", { bearer: process.env.SIFRA_API_KEY }), ctx),
    );
    expect(recent.chats.find((chat) => chat.userId === adaId)?.unansweredCount).toBe(0);
  });

  it("wakes sifra without sending the message text, and still saves the chat if the webhook fails", async () => {
    const ada = await loginAs("chat.ada", "ada-password-1", "198.51.100.130");
    process.env.SIFRA_WEBHOOK_URL = "http://127.0.0.1:9/chat-hook";
    const original = globalThis.fetch;
    let payload = "";
    globalThis.fetch = async (_url, init) => {
      payload = String(init?.body ?? "");
      throw new Error("down");
    };
    try {
      const sent = await sendChat(
        request("/api/chat", {
          method: "POST",
          cookie: ada.cookie,
          csrf: ada.body.csrfToken,
          json: { body: "SECRET CHAT TEXT SHOULD NOT LEAVE" },
        }),
        ctx,
      );
      expect(sent.status).toBe(201);
      expect(JSON.parse(payload)).toEqual({ event: "chat.message", memberId: ada.body.user?.id });
      expect(payload).not.toContain("SECRET CHAT TEXT");
    } finally {
      globalThis.fetch = original;
      delete process.env.SIFRA_WEBHOOK_URL;
    }
  });
});
