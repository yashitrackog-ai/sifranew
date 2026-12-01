import {
  FALLBACK_XAI_MODELS,
  getAssistantConfig,
  publicAssistantConfig,
  updateAssistantSettings,
} from "@/lib/assistant/settings";
import { listXaiModels } from "@/lib/assistant/xai";
import { json, readJson, requireAdmin, requireMutation, requireSession, route } from "@/lib/http";
import { assistantSettingsSchema, parseBody } from "@/lib/validators";

async function modelsFor(apiKey: string | null) {
  if (!apiKey) return { models: FALLBACK_XAI_MODELS, modelsLive: false };
  const live = await listXaiModels(apiKey).catch(() => []);
  return live.length ? { models: live, modelsLive: true } : { models: FALLBACK_XAI_MODELS, modelsLive: false };
}

export const GET = route(async (req) => {
  const { db, user } = await requireSession(req);
  requireAdmin(user);
  const config = await getAssistantConfig(db);
  return json({ settings: publicAssistantConfig(config), ...(await modelsFor(config.apiKey)) });
});

export const PUT = route(async (req) => {
  const { db, user } = await requireMutation(req);
  requireAdmin(user);
  const patch = parseBody(assistantSettingsSchema, await readJson(req));
  const config = await updateAssistantSettings(db, user.id, patch);
  return json({ settings: publicAssistantConfig(config), ...(await modelsFor(config.apiKey)) });
});
