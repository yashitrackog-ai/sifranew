export type WebhookEventName = "submission" | "revision" | "chat.message";

export type WebhookPayload =
  | {
      event: "submission" | "revision";
      caseId: string;
      memberId: string;
    }
  | {
      event: "chat.message";
      memberId: string;
    };

export function buildWebhookPayload(input: WebhookPayload): WebhookPayload {
  if (input.event === "chat.message") {
    return { event: "chat.message", memberId: input.memberId };
  }
  return {
    event: input.event,
    caseId: input.caseId,
    memberId: input.memberId,
  };
}

export async function fireWebhook(
  input: WebhookPayload,
  fetchImpl: typeof fetch = fetch,
) {
  const url = process.env.SIFRA_WEBHOOK_URL;
  if (!url) return { sent: false as const };
  const payload = buildWebhookPayload(input);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (process.env.SIFRA_WEBHOOK_SECRET) {
    headers["x-sifra-webhook-secret"] = process.env.SIFRA_WEBHOOK_SECRET;
  }
  if (process.env.SIFRA_WEBHOOK_AUTHORIZATION) {
    headers.authorization = process.env.SIFRA_WEBHOOK_AUTHORIZATION;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { sent: true as const, ok: response.ok, status: response.status };
  } catch (error) {
    console.error(
      "sifra webhook failed",
      error instanceof Error ? error.name : "error",
    );
    return { sent: true as const, ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}
