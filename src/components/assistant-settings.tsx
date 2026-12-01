"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, KeyRound, Menu, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";

import { AppMenu, useChatUnread } from "@/components/chat-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client-api";
import { CHAT_ASSISTANT_NAME } from "@/lib/constants";
import { formatWhen, type PublicUser } from "@/lib/types";

type Settings = {
  mode: "grok" | "webhook";
  active: "grok" | "webhook";
  keySource: "database" | "env" | "none";
  keyLast4: string | null;
  keyUnreadable: boolean;
  model: string;
  systemPrompt: string;
  promptIsDefault: boolean;
  updatedAt: string | null;
  defaultModel: string;
  defaultSystemPrompt: string;
  envKeyConfigured: boolean;
  webhookConfigured: boolean;
};

type SettingsResponse = { settings: Settings; models: string[]; modelsLive: boolean };
type TestResult =
  | { ok: true; model: string; latencyMs: number; reply: string; models: string[]; keyLast4: string }
  | { ok: false; error: string; kind: string };

const CUSTOM = "__custom__";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <h2 className="font-serif text-lg">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

export function AssistantSettingsApp({ user, csrfToken }: { user: PublicUser; csrfToken: string }) {
  const router = useRouter();
  const chatUnread = useChatUnread();
  const [navOpen, setNavOpen] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelsLive, setModelsLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const [keyDraft, setKeyDraft] = useState("");
  const [test, setTest] = useState<TestResult | null>(null);
  const [modelChoice, setModelChoice] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [prompt, setPrompt] = useState("");

  function apply(data: SettingsResponse) {
    setSettings(data.settings);
    setModels(data.models);
    setModelsLive(data.modelsLive);
    const known = data.models.includes(data.settings.model);
    setModelChoice(known ? data.settings.model : CUSTOM);
    setCustomModel(known ? "" : data.settings.model);
    setPrompt(data.settings.systemPrompt);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      api<SettingsResponse>("/api/admin/assistant")
        .then(apply)
        .catch((caught) => setError(caught instanceof Error ? caught.message : "Could not load settings."))
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function logout() {
    await api("/api/auth/logout", { method: "POST", csrf: csrfToken });
    router.replace("/login");
    router.refresh();
  }

  async function save(patch: Record<string, unknown>, label: string, done: string) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      const data = await api<SettingsResponse>("/api/admin/assistant", { method: "PUT", csrf: csrfToken, body: patch });
      apply(data);
      setNotice(done);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  const selectedModel = modelChoice === CUSTOM ? customModel.trim() : modelChoice;

  async function runTest() {
    setBusy("test");
    setError("");
    setNotice("");
    setTest(null);
    try {
      const result = await api<TestResult>("/api/admin/assistant/test", {
        method: "POST",
        csrf: csrfToken,
        body: { apiKey: keyDraft.trim() || undefined, model: selectedModel || undefined },
      });
      setTest(result);
      if (result.ok && result.models.length) {
        setModels(result.models);
        setModelsLive(true);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not test the key.");
    } finally {
      setBusy(null);
    }
  }

  async function saveKey() {
    const ok = await save({ apiKey: keyDraft.trim() }, "key", "API key saved. It is stored encrypted; only the last 4 characters are shown.");
    if (ok) setKeyDraft("");
  }

  const s = settings;
  const promptDirty = s ? prompt.trim() !== s.systemPrompt.trim() : false;

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="hidden w-64 shrink-0 md:flex">
        <AppMenu role={user.role} unread={chatUnread} active="assistant" onLogout={() => void logout()} />
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
          <Button type="button" variant="outline" size="icon" onClick={() => setNavOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <p className="font-serif text-lg">Assistant settings</p>
        </header>
        <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-8">
          <div>
            <h1 className="font-serif text-xl">Assistant settings</h1>
            <p className="text-sm text-muted-foreground">
              Choose how {CHAT_ASSISTANT_NAME} answers: Grok (xAI) with any account&apos;s API key, or the external sifra bot.
            </p>
          </div>

          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {notice}
            </p>
          ) : null}

          {loading || !s ? (
            <div className="h-64 animate-pulse rounded-lg bg-muted" />
          ) : (
            <>
              <Section title="Status">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {s.active === "grok" ? (
                    <>
                      <Badge>Grok is answering</Badge>
                      <span className="text-muted-foreground">
                        Model <span className="font-mono text-foreground">{s.model}</span> · key ••••{s.keyLast4} (
                        {s.keySource === "database" ? "saved here" : "XAI_API_KEY on the server"})
                      </span>
                    </>
                  ) : s.webhookConfigured ? (
                    <>
                      <Badge variant="secondary">External sifra bot is answering</Badge>
                      <span className="text-muted-foreground">
                        {s.mode === "grok" ? "Add an xAI key to switch to Grok." : "Grok is turned off below."}
                      </span>
                    </>
                  ) : (
                    <>
                      <Badge variant="destructive">No assistant connected</Badge>
                      <span className="text-muted-foreground">Add an xAI API key below so members get replies.</span>
                    </>
                  )}
                </div>
                {s.updatedAt ? <p className="text-xs text-muted-foreground">Last changed {formatWhen(s.updatedAt)}</p> : null}
              </Section>

              <Section
                title="xAI API key"
                description="Paste a key from any xAI account (console.x.ai → API Keys). The key is encrypted before it is stored, and is never shown again."
              >
                <div className="flex items-start gap-3 rounded-md bg-muted/60 px-3 py-2 text-sm">
                  <KeyRound className="mt-0.5 size-4 shrink-0" />
                  <div>
                    {s.keySource === "database" ? (
                      <p>
                        Saved key ending in <span className="font-mono">••••{s.keyLast4}</span> (encrypted).
                        {s.envKeyConfigured ? " It overrides XAI_API_KEY on the server." : ""}
                      </p>
                    ) : s.keySource === "env" ? (
                      <p>
                        Using <span className="font-mono">XAI_API_KEY</span> from the server, ending in{" "}
                        <span className="font-mono">••••{s.keyLast4}</span>. A key saved here takes priority.
                      </p>
                    ) : (
                      <p>No key yet.</p>
                    )}
                    {s.keyUnreadable ? (
                      <p className="mt-1 flex items-center gap-1 text-destructive">
                        <TriangleAlert className="size-4" /> The saved key can no longer be decrypted (SESSION_SECRET changed). Paste it again.
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="xai-key">{s.keySource === "none" ? "API key" : "Replace with a new key"}</Label>
                  <Input
                    id="xai-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="xai-…"
                    value={keyDraft}
                    onChange={(event) => {
                      setKeyDraft(event.target.value);
                      setTest(null);
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy !== null || (!keyDraft.trim() && s.keySource === "none")} onClick={() => void runTest()}>
                    <ShieldCheck />
                    {busy === "test" ? "Testing…" : keyDraft.trim() ? "Test this key" : "Test saved key"}
                  </Button>
                  <Button type="button" disabled={busy !== null || !keyDraft.trim()} onClick={() => void saveKey()}>
                    {busy === "key" ? "Saving…" : "Save key"}
                  </Button>
                  {s.keySource === "database" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => {
                        if (window.confirm("Remove the saved xAI key?")) void save({ apiKey: null }, "remove", "Saved key removed.");
                      }}
                    >
                      Remove saved key
                    </Button>
                  ) : null}
                </div>
                {test ? (
                  test.ok ? (
                    <p className="flex items-center gap-2 text-sm text-emerald-700">
                      <CheckCircle2 className="size-4" /> Key ••••{test.keyLast4} works with {test.model} ({(test.latencyMs / 1000).toFixed(1)} s).
                    </p>
                  ) : (
                    <p className="flex items-center gap-2 text-sm text-destructive">
                      <TriangleAlert className="size-4" /> {test.error}
                    </p>
                  )
                ) : null}
              </Section>

              <Section title="Model" description={modelsLive ? "Models available to this key." : "Common Grok models. Test a key to load the live list."}>
                <div className="space-y-2">
                  <Label htmlFor="model">Grok model</Label>
                  <select
                    id="model"
                    value={modelChoice}
                    onChange={(event) => setModelChoice(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm"
                  >
                    {models.map((model) => (
                      <option key={model} value={model}>
                        {model}
                        {model === s.defaultModel ? " (recommended)" : ""}
                      </option>
                    ))}
                    <option value={CUSTOM}>Other…</option>
                  </select>
                  {modelChoice === CUSTOM ? (
                    <Input
                      aria-label="Custom model name"
                      placeholder="e.g. grok-4.7"
                      value={customModel}
                      onChange={(event) => setCustomModel(event.target.value)}
                    />
                  ) : null}
                </div>
                <Button
                  type="button"
                  disabled={busy !== null || !selectedModel || selectedModel === s.model}
                  onClick={() => void save({ model: selectedModel }, "model", `Model set to ${selectedModel}.`)}
                >
                  {busy === "model" ? "Saving…" : "Save model"}
                </Button>
              </Section>

              <Section title="Who answers" description="Grok answers inside the app and streams the reply. The external bot answers through the bot API and webhook.">
                <div className="space-y-2 text-sm">
                  <label className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="mode"
                      className="mt-1"
                      checked={s.mode === "grok"}
                      disabled={busy !== null}
                      onChange={() => void save({ mode: "grok" }, "mode", "Grok will answer new messages.")}
                    />
                    <span>
                      <span className="font-medium">Grok (xAI)</span>
                      <span className="block text-muted-foreground">Uses the key above. Falls back to the external bot if no key is set.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="mode"
                      className="mt-1"
                      checked={s.mode === "webhook"}
                      disabled={busy !== null}
                      onChange={() => void save({ mode: "webhook" }, "mode", "The external sifra bot will answer new messages.")}
                    />
                    <span>
                      <span className="font-medium">External sifra bot</span>
                      <span className="block text-muted-foreground">
                        {s.webhookConfigured ? "SIFRA_WEBHOOK_URL is set." : "SIFRA_WEBHOOK_URL is not set, so the bot must poll the bot API."}
                      </span>
                    </span>
                  </label>
                </div>
              </Section>

              <Section
                title="Drafting instructions"
                description="The system prompt Grok follows for every member. The default is tuned for Indian legal drafting: notices, agreements, petitions and affidavits."
              >
                <Label htmlFor="prompt" className="sr-only">
                  Drafting instructions
                </Label>
                <Textarea
                  id="prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  rows={16}
                  maxLength={30000}
                  className="max-h-[32rem] font-mono text-xs leading-5"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={busy !== null || !promptDirty || !prompt.trim()}
                    onClick={() => void save({ systemPrompt: prompt }, "prompt", "Instructions saved.")}
                  >
                    {busy === "prompt" ? "Saving…" : "Save instructions"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy !== null || s.promptIsDefault}
                    onClick={() => {
                      if (window.confirm("Replace the instructions with the default legal drafting prompt?")) {
                        void save({ systemPrompt: null }, "prompt", "Instructions reset to the default.");
                      }
                    }}
                  >
                    <RotateCcw />
                    Reset to default
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {s.promptIsDefault ? "Using the default." : "Customised."} {prompt.length.toLocaleString("en-IN")} / 30,000
                  </span>
                </div>
              </Section>
            </>
          )}
        </main>
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-[min(100%,16rem)] border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
          <SheetHeader className="sr-only">
            <SheetTitle>Menu</SheetTitle>
          </SheetHeader>
          <AppMenu
            role={user.role}
            unread={chatUnread}
            active="assistant"
            onLogout={() => void logout()}
            onNavigate={() => setNavOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
