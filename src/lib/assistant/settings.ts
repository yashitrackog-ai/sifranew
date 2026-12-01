import { inArray, sql } from "drizzle-orm";

import type { AppDatabase } from "@/db";
import { appSettings } from "@/db/schema";
import { DEFAULT_LEGAL_SYSTEM_PROMPT } from "@/lib/assistant/legal-prompt";
import { HttpError } from "@/lib/errors";
import { openSecret, sealSecret } from "@/lib/secret-box";

export const DEFAULT_XAI_MODEL = "grok-4.7";
export const SYSTEM_PROMPT_MAX = 30_000;

/** Shown when the live model list cannot be fetched. Check https://docs.x.ai/docs/models. */
export const FALLBACK_XAI_MODELS = [
  "grok-4.7",
  "grok-4.6",
  "grok-4.5",
  "grok-4.3",
  "grok-4.20-0309-reasoning",
  "grok-4.20-0309-non-reasoning",
];

export type AssistantMode = "grok" | "webhook";

const KEYS = {
  apiKey: "xai.api_key",
  model: "xai.model",
  prompt: "assistant.system_prompt",
  mode: "assistant.mode",
} as const;

const KEY_PURPOSE = "xai-api-key";

type Row = typeof appSettings.$inferSelect;

async function readRows(db: AppDatabase) {
  const rows = await db.select().from(appSettings).where(inArray(appSettings.key, Object.values(KEYS)));
  return new Map<string, Row>(rows.map((row) => [row.key, row]));
}

function envKey() {
  const value = process.env.XAI_API_KEY?.trim();
  return value ? value : null;
}

export function last4(value: string) {
  return value.slice(-4);
}

export function webhookConfigured() {
  return Boolean(process.env.SIFRA_WEBHOOK_URL);
}

export type AssistantConfig = {
  mode: AssistantMode;
  /** "grok" when replies come from xAI, "webhook" when the external sifra bot answers. */
  active: AssistantMode;
  apiKey: string | null;
  keySource: "database" | "env" | "none";
  keyLast4: string | null;
  /** True when a key is stored but cannot be decrypted (SESSION_SECRET changed). */
  keyUnreadable: boolean;
  model: string;
  systemPrompt: string;
  promptIsDefault: boolean;
  updatedAt: string | null;
};

export async function getAssistantConfig(db: AppDatabase): Promise<AssistantConfig> {
  const rows = await readRows(db);
  const mode: AssistantMode = rows.get(KEYS.mode)?.value === "webhook" ? "webhook" : "grok";
  const sealed = rows.get(KEYS.apiKey)?.value ?? null;
  const stored = sealed ? openSecret(sealed, KEY_PURPOSE) : null;
  const fromEnv = envKey();
  const apiKey = stored ?? fromEnv;
  const keySource = stored ? "database" : fromEnv ? "env" : "none";
  const customPrompt = rows.get(KEYS.prompt)?.value?.trim();
  const updated = [...rows.values()].map((row) => row.updatedAt.getTime());
  return {
    mode,
    active: mode === "grok" && apiKey ? "grok" : "webhook",
    apiKey,
    keySource,
    keyLast4: apiKey ? last4(apiKey) : null,
    keyUnreadable: Boolean(sealed && !stored),
    model: rows.get(KEYS.model)?.value || DEFAULT_XAI_MODEL,
    systemPrompt: customPrompt || DEFAULT_LEGAL_SYSTEM_PROMPT,
    promptIsDefault: !customPrompt,
    updatedAt: updated.length ? new Date(Math.max(...updated)).toISOString() : null,
  };
}

/** Safe to send to an admin's browser: never includes the key itself. */
export function publicAssistantConfig(config: AssistantConfig) {
  const { apiKey: _omit, ...rest } = config;
  void _omit;
  return {
    ...rest,
    defaultModel: DEFAULT_XAI_MODEL,
    defaultSystemPrompt: DEFAULT_LEGAL_SYSTEM_PROMPT,
    envKeyConfigured: Boolean(envKey()),
    webhookConfigured: webhookConfigured(),
  };
}

export function normalizeApiKey(value: string) {
  const key = value.trim();
  if (key.length < 20 || key.length > 400 || /\s/.test(key)) {
    throw new HttpError(400, "That does not look like an xAI API key. Copy it again from console.x.ai.");
  }
  return key;
}

export function normalizeModel(value: string) {
  const model = value.trim();
  if (!/^[a-zA-Z0-9._:-]{2,80}$/.test(model)) throw new HttpError(400, "Choose a valid model name.");
  return model;
}

async function upsert(db: AppDatabase, key: string, value: string, userId: string) {
  const now = new Date();
  await db
    .insert(appSettings)
    .values({ key, value, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: sql`excluded.value`, updatedBy: userId, updatedAt: now },
    });
}

async function remove(db: AppDatabase, key: string) {
  await db.delete(appSettings).where(inArray(appSettings.key, [key]));
}

export type AssistantSettingsPatch = {
  apiKey?: string | null;
  model?: string | null;
  systemPrompt?: string | null;
  mode?: AssistantMode;
};

export async function updateAssistantSettings(db: AppDatabase, userId: string, patch: AssistantSettingsPatch) {
  if (patch.apiKey === null) await remove(db, KEYS.apiKey);
  else if (typeof patch.apiKey === "string") {
    await upsert(db, KEYS.apiKey, sealSecret(normalizeApiKey(patch.apiKey), KEY_PURPOSE), userId);
  }
  if (patch.model === null) await remove(db, KEYS.model);
  else if (typeof patch.model === "string") await upsert(db, KEYS.model, normalizeModel(patch.model), userId);
  if (patch.systemPrompt === null) await remove(db, KEYS.prompt);
  else if (typeof patch.systemPrompt === "string") {
    const prompt = patch.systemPrompt.replace(/\u0000/g, "").trim();
    if (prompt.length > SYSTEM_PROMPT_MAX) {
      throw new HttpError(400, `Keep the instructions under ${SYSTEM_PROMPT_MAX.toLocaleString("en-IN")} characters.`);
    }
    if (!prompt || prompt === DEFAULT_LEGAL_SYSTEM_PROMPT) await remove(db, KEYS.prompt);
    else await upsert(db, KEYS.prompt, prompt, userId);
  }
  if (patch.mode) await upsert(db, KEYS.mode, patch.mode, userId);
  return getAssistantConfig(db);
}
