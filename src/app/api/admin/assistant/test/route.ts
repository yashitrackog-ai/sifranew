import { getAssistantConfig, normalizeApiKey, normalizeModel } from "@/lib/assistant/settings";
import { listXaiModels, testXaiKey, XaiError } from "@/lib/assistant/xai";
import { HttpError } from "@/lib/errors";
import { json, readJson, requireAdmin, requireMutation, route } from "@/lib/http";
import { assistantTestSchema, parseBody } from "@/lib/validators";

export const maxDuration = 60;

/** Checks a pasted (unsaved) key, or the saved one, with a tiny request. The key is never echoed back. */
export const POST = route(async (req) => {
  const { db, user } = await requireMutation(req);
  requireAdmin(user);
  const body = parseBody(assistantTestSchema, await readJson(req));
  const config = await getAssistantConfig(db);
  const apiKey = body.apiKey?.trim() ? normalizeApiKey(body.apiKey) : config.apiKey;
  if (!apiKey) throw new HttpError(400, "Paste an xAI API key first.");
  const model = body.model?.trim() ? normalizeModel(body.model) : config.model;
  try {
    const [result, models] = await Promise.all([testXaiKey(apiKey, model), listXaiModels(apiKey).catch(() => [])]);
    return json({ ok: true, model, latencyMs: result.latencyMs, reply: result.reply, models, keyLast4: apiKey.slice(-4) });
  } catch (error) {
    if (error instanceof XaiError) return json({ ok: false, error: error.message, kind: error.kind }, 200);
    throw error;
  }
});
