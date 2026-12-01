import { afterEach, describe, expect, it } from "vitest";

import { buildWebhookPayload, fireWebhook } from "@/lib/webhook";

describe("sifra webhook", () => {
  afterEach(() => {
    delete process.env.SIFRA_WEBHOOK_URL;
    delete process.env.SIFRA_WEBHOOK_SECRET;
    delete process.env.SIFRA_WEBHOOK_AUTHORIZATION;
  });

  it("sends only the case id and member id", () => {
    const payload = buildWebhookPayload({
      event: "submission",
      caseId: "case-1",
      memberId: "member-1",
    });
    expect(payload).toEqual({ event: "submission", caseId: "case-1", memberId: "member-1" });
    expect(Object.keys(payload).sort()).toEqual(["caseId", "event", "memberId"]);
  });

  it("does not fail the caller when the webhook endpoint is down", async () => {
    process.env.SIFRA_WEBHOOK_URL = "http://127.0.0.1:9/sifra";
    process.env.SIFRA_WEBHOOK_SECRET = "hook-secret";
    const calls: { body?: string; secret?: string }[] = [];
    const result = await fireWebhook(
      { event: "revision", caseId: "case-9", memberId: "member-9" },
      async (_url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({ body: String(init?.body), secret: headers.get("x-sifra-webhook-secret") ?? undefined });
        throw new Error("connection refused");
      },
    );
    expect(result.ok).toBe(false);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      event: "revision",
      caseId: "case-9",
      memberId: "member-9",
    });
    expect(calls[0]?.secret).toBe("hook-secret");
    expect(calls[0]?.body).not.toContain("attachment");
  });

  it("sends Authorization verbatim and still sends the webhook secret", async () => {
    process.env.SIFRA_WEBHOOK_URL = "http://127.0.0.1:9/sifra";
    process.env.SIFRA_WEBHOOK_SECRET = "hook-secret";
    process.env.SIFRA_WEBHOOK_AUTHORIZATION = "Bearer webhook-token";
    let authorization = "";
    let secret = "";
    await fireWebhook({ event: "chat.message", memberId: "member-3" }, async (_url, init) => {
      const headers = new Headers(init?.headers);
      authorization = headers.get("authorization") ?? "";
      secret = headers.get("x-sifra-webhook-secret") ?? "";
      return new Response(null, { status: 204 });
    });
    expect(authorization).toBe("Bearer webhook-token");
    expect(secret).toBe("hook-secret");
  });
});
