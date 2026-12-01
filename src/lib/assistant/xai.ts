export const XAI_BASE_URL = "https://api.x.ai/v1";

export type XaiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export type XaiMessage = {
  role: "system" | "user" | "assistant";
  content: string | XaiContentPart[];
};

export type XaiErrorKind =
  | "invalid_key"
  | "no_credits"
  | "rate_limited"
  | "bad_model"
  | "too_long"
  | "unavailable"
  | "timeout"
  | "network"
  | "bad_request";

/** An xAI failure with a message that is safe to show to members. Never contains the key. */
export class XaiError extends Error {
  kind: XaiErrorKind;
  status: number;

  constructor(kind: XaiErrorKind, message: string, status = 0) {
    super(message);
    this.name = "XaiError";
    this.kind = kind;
    this.status = status;
  }
}

function redact(text: string) {
  return text.replace(/xai-[A-Za-z0-9_-]{8,}/g, "xai-…");
}

export function classifyXaiError(status: number, rawBody: string): XaiError {
  let detail = rawBody;
  try {
    const parsed = JSON.parse(rawBody) as { error?: string | { message?: string }; code?: string; message?: string };
    detail =
      (typeof parsed.error === "string" ? parsed.error : parsed.error?.message) ?? parsed.message ?? parsed.code ?? rawBody;
  } catch {
    /* not JSON */
  }
  const lower = detail.toLowerCase();
  if (status === 401 || status === 403 || /api key|apikey|unauthori[sz]ed|incorrect key/.test(lower)) {
    if (status === 403 && /credit|billing|spend|balance|quota/.test(lower)) {
      return new XaiError("no_credits", "The xAI account has no credits left. Add credits at console.x.ai, then try again.", status);
    }
    return new XaiError(
      "invalid_key",
      "The xAI API key was rejected. An admin can paste a valid key in Admin → Assistant settings.",
      status,
    );
  }
  if (status === 402 || /credit|billing|spending limit|insufficient|balance/.test(lower)) {
    return new XaiError("no_credits", "The xAI account has no credits left. Add credits at console.x.ai, then try again.", status);
  }
  if (status === 429) {
    return new XaiError("rate_limited", "Grok is busy for this API key (rate limit). Wait a minute and try again.", status);
  }
  if (status === 404 || /model.*(not found|does not exist|not available|invalid)|unknown model/.test(lower)) {
    return new XaiError(
      "bad_model",
      "The selected Grok model is not available for this key. An admin can pick another model in Admin → Assistant settings.",
      status,
    );
  }
  if (status === 413 || /context length|maximum context|too many tokens|too long/.test(lower)) {
    return new XaiError("too_long", "This conversation and its files are too long for the model. Start with a shorter message or fewer files.", status);
  }
  if (status >= 500) {
    return new XaiError("unavailable", "Grok is temporarily unavailable. Try again in a moment.", status);
  }
  return new XaiError("bad_request", `Grok could not process that request: ${redact(detail).slice(0, 300)}`, status);
}

async function post(apiKey: string, path: string, body: unknown, signal?: AbortSignal) {
  try {
    return await fetch(`${XAI_BASE_URL}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new XaiError("timeout", "Grok took too long to answer. Try again.");
    }
    throw new XaiError("network", "Could not reach Grok. Check the connection and try again.");
  }
}

export type StreamEvent =
  | { type: "content"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "finish"; reason: string | null };

/** Streams an OpenAI-compatible chat completion from xAI. */
export async function* streamChatCompletion(input: {
  apiKey: string;
  model: string;
  messages: XaiMessage[];
  temperature?: number;
  signal?: AbortSignal;
}): AsyncGenerator<StreamEvent> {
  const response = await post(
    input.apiKey,
    "/chat/completions",
    {
      model: input.model,
      messages: input.messages,
      stream: true,
      ...(input.temperature != null ? { temperature: input.temperature } : {}),
    },
    input.signal,
  );
  if (!response.ok || !response.body) {
    throw classifyXaiError(response.status, await response.text().catch(() => ""));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finish: string | null = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let chunk: {
          error?: unknown;
          choices?: { delta?: { content?: string | null; reasoning_content?: string | null }; finish_reason?: string | null }[];
        };
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error) throw classifyXaiError(500, JSON.stringify(chunk.error));
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.delta?.reasoning_content) yield { type: "reasoning", text: choice.delta.reasoning_content };
        if (choice.delta?.content) yield { type: "content", text: choice.delta.content };
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    }
  } catch (error) {
    if (error instanceof XaiError) throw error;
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new XaiError("timeout", "Grok took too long to answer. Try again.");
    }
    throw new XaiError("network", "The connection to Grok dropped. Try again.");
  } finally {
    reader.releaseLock();
  }
  yield { type: "finish", reason: finish };
}

/** Sends a one-line prompt to check that the key and model work. */
export async function testXaiKey(apiKey: string, model: string) {
  const started = Date.now();
  const response = await post(
    apiKey,
    "/chat/completions",
    {
      model,
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
      max_tokens: 400,
    },
    AbortSignal.timeout(45_000),
  );
  const text = await response.text();
  if (!response.ok) throw classifyXaiError(response.status, text);
  let reply = "";
  try {
    const parsed = JSON.parse(text) as { model?: string; choices?: { message?: { content?: string } }[] };
    reply = parsed.choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    /* ignore */
  }
  return { latencyMs: Date.now() - started, reply: reply.slice(0, 200) };
}

/** Lists chat-capable models for this key (image/video/voice models are filtered out). */
export async function listXaiModels(apiKey: string) {
  let response: Response;
  try {
    response = await fetch(`${XAI_BASE_URL}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new XaiError("network", "Could not reach xAI to list models.");
  }
  const text = await response.text();
  if (!response.ok) throw classifyXaiError(response.status, text);
  const parsed = JSON.parse(text) as { data?: { id: string }[] };
  return (parsed.data ?? [])
    .map((model) => model.id)
    .filter((id) => id.startsWith("grok") && !/imagine|image|video|voice|vision-beta|tts|stt/.test(id))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}
