import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as adminCreate } from "@/app/api/admin/members/route";
import { GET as listMembers } from "@/app/api/admin/members/route";
import { PATCH as patchMember } from "@/app/api/admin/members/[id]/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { GET as downloadBotFile } from "@/app/api/bot/attachments/[id]/route";
import { POST as progressRoute } from "@/app/api/bot/cases/[id]/progress/route";
import { POST as replyRoute } from "@/app/api/bot/cases/[id]/reply/route";
import { GET as workRoute } from "@/app/api/bot/work/route";
import { GET as getCase } from "@/app/api/cases/[id]/route";
import { POST as postMessage } from "@/app/api/cases/[id]/messages/route";
import { GET as listCases, POST as createCase } from "@/app/api/cases/route";
import { GET as downloadFile } from "@/app/api/files/[id]/route";
import { POST as setupRoute } from "@/app/api/setup/route";
import { POST as uploadRoute } from "@/app/api/uploads/route";
import { useTestDatabase } from "@/db";
import { createTestDatabase } from "@/db/test-db";
import { login } from "@/lib/auth";
import { signAttachmentDownload } from "@/lib/security";

const ctx = { params: Promise.resolve({}) };
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("draft-body")]);

let closeDb: (() => Promise<void>) | undefined;
let dataDir = "";

function callCtx(id: string) {
  return { params: Promise.resolve({ id }) };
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
    origin?: string | null;
  } = {},
) {
  const headers = new Headers();
  if (init.origin !== null) headers.set("origin", init.origin ?? "http://localhost");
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
  const body = await read<{ csrfToken?: string; error?: string; user?: { id: string } }>(response);
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith("sifra_session="))
    ?.split(";")[0];
  return { status: response.status, body, cookie: cookie ?? "" };
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "sifra-desk-"));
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
      json: { loginId: "admin", password: "admin-password-1", displayName: "Office Admin" },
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

describe("auth", () => {
  it("closes setup after the first administrator exists", async () => {
    const again = await setupRoute(
      request("/api/setup", {
        method: "POST",
        bearer: process.env.ADMIN_SETUP_TOKEN,
        json: { loginId: "other", password: "admin-password-1", displayName: "Other" },
      }),
      ctx,
    );
    expect(again.status).toBe(410);
    const missing = await setupRoute(
      request("/api/setup", {
        method: "POST",
        bearer: "wrong-token",
        json: { loginId: "other", password: "admin-password-1", displayName: "Other" },
      }),
      ctx,
    );
    expect(missing.status).toBe(401);
  });

  it("rejects a wrong password and an unknown login with the same message", async () => {
    const wrong = await loginAs("admin", "not-the-password", "198.51.100.10");
    const missing = await loginAs("nobody", "not-the-password", "198.51.100.11");
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(wrong.body.error).toBe(missing.body.error);
  });

  it("rate limits repeated failures", async () => {
    const ip = "198.51.100.20";
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await loginAs("rate.limited", "bad-password", ip);
      expect(response.status).toBe(401);
    }
    const locked = await loginAs("rate.limited", "bad-password", ip);
    expect(locked.status).toBe(429);
  });

  it("requires the CSRF header on cookie mutations", async () => {
    const admin = await loginAs("admin", "admin-password-1", "198.51.100.30");
    const blocked = await createCase(
      request("/api/cases", {
        method: "POST",
        cookie: admin.cookie,
        json: { caseName: "Nope", party: "A", court: "B", instructions: "C" },
      }),
      ctx,
    );
    expect(blocked.status).toBe(403);
  });
});

describe("isolation", () => {
  let adaCookie = "";
  let adaCsrf = "";
  let adaId = "";
  let benCookie = "";
  let benCsrf = "";
  let adminCookie = "";
  let adminCsrf = "";
  let caseId = "";
  let attachmentId = "";

  beforeAll(async () => {
    const admin = await loginAs("admin", "admin-password-1", "198.51.100.40");
    adminCookie = admin.cookie;
    adminCsrf = admin.body.csrfToken ?? "";
    const ada = await adminCreate(
      request("/api/admin/members", {
        method: "POST",
        cookie: adminCookie,
        csrf: adminCsrf,
        json: { loginId: "ada", password: "ada-password-1", displayName: "Ada Cole", role: "MEMBER" },
      }),
      ctx,
    );
    expect(ada.status).toBe(201);
    const ben = await adminCreate(
      request("/api/admin/members", {
        method: "POST",
        cookie: adminCookie,
        csrf: adminCsrf,
        json: { loginId: "ben", password: "ben-password-1", displayName: "Ben Ortiz", role: "MEMBER" },
      }),
      ctx,
    );
    expect(ben.status).toBe(201);
    const adaSession = await loginAs("ada", "ada-password-1", "198.51.100.41");
    const benSession = await loginAs("ben", "ben-password-1", "198.51.100.42");
    adaCookie = adaSession.cookie;
    adaCsrf = adaSession.body.csrfToken ?? "";
    adaId = adaSession.body.user?.id ?? "";
    benCookie = benSession.cookie;
    benCsrf = benSession.body.csrfToken ?? "";

    const form = new FormData();
    form.set("file", new File([pdf], "exhibit.pdf", { type: "application/pdf" }));
    const uploaded = await uploadRoute(
      request("/api/uploads", { method: "POST", cookie: adaCookie, csrf: adaCsrf, form }),
      ctx,
    );
    const uploadBody = await read<{ upload?: { id: string }; error?: string }>(uploaded);
    expect(uploaded.status, uploadBody.error).toBe(201);
    const stolen = await createCase(
      request("/api/cases", {
        method: "POST",
        cookie: benCookie,
        csrf: benCsrf,
        json: {
          caseName: "Stolen",
          party: "Other",
          court: "SDNY",
          instructions: "Use Ada's file.",
          uploadIds: [uploadBody.upload?.id],
        },
      }),
      ctx,
    );
    expect(stolen.status).toBe(400);

    const created = await createCase(
      request("/api/cases", {
        method: "POST",
        cookie: adaCookie,
        csrf: adaCsrf,
        json: {
          caseName: "Cole v. Northwind",
          party: "Northwind LLC",
          court: "S.D.N.Y.",
          instructions: "Draft the joint case management report.",
          uploadIds: [uploadBody.upload?.id],
        },
      }),
      ctx,
    );
    const createdBody = await read<{ caseId: string }>(created);
    expect(created.status).toBe(201);
    caseId = createdBody.caseId;
    const detail = await read<{ case: { messages: { attachments: { id: string }[] }[] } }>(
      await getCase(request(`/api/cases/${caseId}`, { cookie: adaCookie }), callCtx(caseId)),
    );
    attachmentId = detail.case.messages[0]?.attachments[0]?.id ?? "";
    expect(attachmentId).not.toBe("");
  });

  it("shows a member only their own cases and files", async () => {
    const adaList = await read<{ cases: { id: string }[] }>(
      await listCases(request("/api/cases", { cookie: adaCookie }), ctx),
    );
    const benList = await read<{ cases: { id: string }[] }>(
      await listCases(request("/api/cases", { cookie: benCookie }), ctx),
    );
    const adminList = await read<{ cases: { id: string }[] }>(
      await listCases(request("/api/cases", { cookie: adminCookie }), ctx),
    );
    expect(adaList.cases.map((item) => item.id)).toContain(caseId);
    expect(benList.cases.map((item) => item.id)).not.toContain(caseId);
    expect(adminList.cases.map((item) => item.id)).not.toContain(caseId);

    expect((await getCase(request(`/api/cases/${caseId}`, { cookie: benCookie }), callCtx(caseId))).status).toBe(404);
    expect((await getCase(request(`/api/cases/${caseId}`, { cookie: adminCookie }), callCtx(caseId))).status).toBe(404);
    expect((await downloadFile(request(`/api/files/${attachmentId}`, { cookie: benCookie }), callCtx(attachmentId))).status).toBe(404);
    expect((await downloadFile(request(`/api/files/${attachmentId}`, { cookie: adaCookie }), callCtx(attachmentId))).status).toBe(200);

    const revision = await postMessage(
      request(`/api/cases/${caseId}/messages`, {
        method: "POST",
        cookie: benCookie,
        csrf: benCsrf,
        json: { body: "Change the caption." },
      }),
      callCtx(caseId),
    );
    expect(revision.status).toBe(404);
    expect((await listMembers(request("/api/admin/members", { cookie: adaCookie }), ctx)).status).toBe(403);
  });

  it("lets sifra read pending work and return a draft the owner can see", async () => {
    expect((await workRoute(request("/api/bot/work"), ctx)).status).toBe(401);
    const workResponse = await workRoute(
      request("/api/bot/work", { bearer: process.env.SIFRA_API_KEY }),
      ctx,
    );
    const workBody = await read<{
      work: {
        caseId: string;
        memberId: string;
        pendingMessages: { body: string; attachments: { downloadUrl: string; id: string }[] }[];
      }[];
    }>(workResponse);
    const item = workBody.work.find((entry) => entry.caseId === caseId);
    expect(item?.memberId).toBe(adaId);
    expect(item?.pendingMessages[0]?.body).toContain("joint case management report");
    const serialized = JSON.stringify(workBody);
    expect(serialized).not.toContain("local:");
    expect(serialized).not.toContain("storageKey");
    const downloadUrl = item?.pendingMessages[0]?.attachments[0]?.downloadUrl ?? "";
    expect(downloadUrl).toContain(`/api/bot/attachments/${attachmentId}`);

    const signed = await downloadBotFile(new NextRequest(downloadUrl), callCtx(attachmentId));
    expect(signed.status).toBe(200);
    expect(signed.headers.get("content-type")).toContain("application/pdf");
    const expiredPath = signAttachmentDownload(attachmentId, Date.now() - 60 * 60 * 1000);
    const expired = await downloadBotFile(
      new NextRequest(`http://localhost${expiredPath}`),
      callCtx(attachmentId),
    );
    expect(expired.status).toBe(401);
    const withSig = await downloadFile(
      new NextRequest(`http://localhost${downloadUrl.replace(/^https?:\/\/[^/]+/, "")}`, {
        headers: { cookie: benCookie },
      }),
      callCtx(attachmentId),
    );
    expect(withSig.status).toBe(404);

    expect(
      (await progressRoute(request(`/api/bot/cases/${caseId}/progress`, { method: "POST", bearer: process.env.SIFRA_API_KEY }), callCtx(caseId))).status,
    ).toBe(200);

    const form = new FormData();
    form.set("body", "Joint case management report attached.");
    form.set(
      "file",
      new File([docx], "JCMR.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    const reply = await replyRoute(
      request(`/api/bot/cases/${caseId}/reply`, { method: "POST", bearer: process.env.SIFRA_API_KEY, form }),
      callCtx(caseId),
    );
    expect(reply.status).toBe(201);

    const detail = await read<{ case: { status: string; memberUnread: boolean; messages: { author: string; body: string }[] } }>(
      await getCase(request(`/api/cases/${caseId}`, { cookie: adaCookie }), callCtx(caseId)),
    );
    expect(detail.case.status).toBe("COMPLETED");
    expect(detail.case.memberUnread).toBe(true);
    expect(detail.case.messages.some((message) => message.author === "SIFRA" && message.body.includes("attached"))).toBe(true);
    expect((await getCase(request(`/api/cases/${caseId}`, { cookie: benCookie }), callCtx(caseId))).status).toBe(404);

    const revision = await postMessage(
      request(`/api/cases/${caseId}/messages`, {
        method: "POST",
        cookie: adaCookie,
        csrf: adaCsrf,
        json: { body: "Please move the deadline to June 2." },
      }),
      callCtx(caseId),
    );
    expect(revision.status).toBe(201);
    const again = await read<{ work: { caseId: string; status: string; pendingMessages: { body: string }[] }[] }>(
      await workRoute(request("/api/bot/work", { bearer: process.env.SIFRA_API_KEY }), ctx),
    );
    const pending = again.work.find((entry) => entry.caseId === caseId);
    expect(pending?.status).toBe("REVISION_REQUESTED");
    expect(pending?.pendingMessages.some((message) => message.body.includes("June 2"))).toBe(true);
  });

  it("still accepts a submission when the webhook fails, and omits document text", async () => {
    process.env.SIFRA_WEBHOOK_URL = "http://127.0.0.1:9/hook";
    const original = globalThis.fetch;
    let payload = "";
    globalThis.fetch = async (_url, init) => {
      payload = String(init?.body ?? "");
      throw new Error("down");
    };
    try {
      const created = await createCase(
        request("/api/cases", {
          method: "POST",
          cookie: adaCookie,
          csrf: adaCsrf,
          json: {
            caseName: "Webhook matter",
            party: "Example Co",
            court: "D. Mass.",
            instructions: "SECRET INSTRUCTIONS SHOULD NOT LEAVE",
          },
        }),
        ctx,
      );
      expect(created.status).toBe(201);
      expect(JSON.parse(payload)).toEqual({
        event: "submission",
        caseId: expect.any(String),
        memberId: adaId,
      });
      expect(payload).not.toContain("SECRET INSTRUCTIONS");
    } finally {
      globalThis.fetch = original;
      delete process.env.SIFRA_WEBHOOK_URL;
    }
  });

  it("accepts an email address as a login ID", async () => {
    const created = await adminCreate(
      request("/api/admin/members", {
        method: "POST",
        cookie: adminCookie,
        csrf: adminCsrf,
        json: {
          loginId: "Aarohi@DWIcard.com",
          password: "aarohi-password-1",
          displayName: "Aarohi",
          role: "MEMBER",
        },
      }),
      ctx,
    );
    const createdBody = await read<{ member?: { loginId: string }; error?: string }>(created);
    expect(created.status, createdBody.error).toBe(201);
    expect(createdBody.member?.loginId).toBe("aarohi@dwicard.com");
    const session = await loginAs("aarohi@dwicard.com", "aarohi-password-1", "198.51.100.90");
    expect(session.status).toBe(200);
    expect(session.body.user?.id).toBeTruthy();
  });

  it("disables a member and ends their session", async () => {
    const members = await read<{ members: { id: string; loginId: string }[] }>(
      await listMembers(request("/api/admin/members", { cookie: adminCookie }), ctx),
    );
    const ben = members.members.find((member) => member.loginId === "ben");
    expect(ben).toBeTruthy();
    const patched = await patchMember(
      request(`/api/admin/members/${ben?.id}`, {
        method: "PATCH",
        cookie: adminCookie,
        csrf: adminCsrf,
        json: { disabled: true },
      }),
      callCtx(ben?.id ?? ""),
    );
    expect(patched.status).toBe(200);
    const me = await meRoute(request("/api/auth/me", { cookie: benCookie }), ctx);
    expect(me.status).toBe(401);
    const attempt = await loginAs("ben", "ben-password-1", "198.51.100.77");
    expect(attempt.status).toBe(401);
    await logoutRoute(request("/api/auth/logout", { method: "POST", cookie: adaCookie, csrf: adaCsrf }), ctx);
    expect((await meRoute(request("/api/auth/me", { cookie: adaCookie }), ctx)).status).toBe(401);
  });
});

describe("login service", () => {
  it("stores a session that can be read back", async () => {
    const { getDb } = await import("@/db");
    const db = await getDb();
    const result = await login(db, { loginId: "Ada", password: "ada-password-1", ip: "203.0.113.5" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.user.loginId).toBe("ada");
  });
});
