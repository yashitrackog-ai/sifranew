"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, FileText, Menu, Paperclip, RotateCcw, Send, X } from "lucide-react";

import { AppMenu, useChatUnread } from "@/components/chat-nav";
import { MarkdownBody } from "@/components/markdown-body";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/client-api";
import { CHAT_ASSISTANT_NAME, CHAT_POLL_IDLE_MS, CHAT_POLL_PENDING_MS, CHAT_TYPING_MS, MAX_FILES_PER_MESSAGE } from "@/lib/constants";
import { stageFiles } from "@/lib/stage-files";
import { formatBytes, formatWhen, type PublicUser } from "@/lib/types";

type ChatAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

type ChatMessage = {
  id: string;
  role: "member" | "sifra";
  body: string;
  createdAt: string;
  attachments: ChatAttachment[];
  local?: boolean;
};

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const next = [...current];
  for (const item of incoming) {
    const same = next.findIndex((message) => message.id === item.id);
    if (same >= 0) {
      next[same] = item;
      continue;
    }
    const localIndex = next.findIndex((message) => message.local && message.role === "member" && message.body === item.body);
    if (localIndex >= 0) next[localIndex] = item;
    else next.push(item);
  }
  return next;
}

function Receipt({ state }: { state: "sending" | "sent" | "seen" }) {
  const label = state === "sending" ? "Sending" : state === "sent" ? "Sent" : "Seen";
  return (
    <span aria-label={label} className="tracking-tight">
      {state === "sending" ? "·" : state === "sent" ? "✓" : "✓✓"}
    </span>
  );
}

function receipt(message: ChatMessage, all: ChatMessage[]) {
  if (message.local) return "sending" as const;
  const sentAt = new Date(message.createdAt).getTime();
  const seen = all.some(
    (item) => item.role === "sifra" && new Date(item.createdAt).getTime() >= sentAt,
  );
  return seen ? ("seen" as const) : ("sent" as const);
}

const ACCEPT = ".pdf,.docx,.png,.jpg,.jpeg,.gif,.webp,application/pdf,image/*";

/** A Grok reply can keep running on the server for up to this long after the browser lets go. */
const GROK_STALE_MS = 5 * 60_000;

type AssistantMode = "grok" | "webhook";
type ReplyEvent =
  | { t: "thinking" }
  | { t: "delta"; v: string }
  | { t: "done"; message: ChatMessage }
  | { t: "skipped" }
  | { t: "error"; error: string; kind: string };

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-background hover:text-foreground"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      aria-label="Copy reply"
    >
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function ChatApp({ user, csrfToken }: { user: PublicUser; csrfToken: string }) {
  const router = useRouter();
  const unread = useChatUnread();
  const [navOpen, setNavOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [uploadNote, setUploadNote] = useState("");
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = useRef<string | null>(null);
  const stickToBottom = useRef(true);
  const waitingRef = useRef(false);
  const sendingRef = useRef(0);
  const pollTimer = useRef(0);
  const [assistant, setAssistant] = useState<AssistantMode>("webhook");
  const [streamText, setStreamText] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [replyError, setReplyError] = useState("");
  const streamingRef = useRef(false);
  const replyAgain = useRef(false);

  function rememberCursor(list: ChatMessage[]) {
    const lastServer = [...list].reverse().find((message) => !message.local);
    if (lastServer) cursor.current = lastServer.id;
  }

  async function load(initial = false) {
    const params = new URLSearchParams({ markRead: "1" });
    if (!initial && cursor.current) params.set("cursor", cursor.current);
    const data = await api<{ messages: ChatMessage[]; waiting: boolean; assistant?: AssistantMode }>(
      `/api/chat?${params.toString()}`,
    );
    if (data.assistant) setAssistant(data.assistant);
    let nextWaiting = data.waiting;
    setMessages((current) => {
      const next = initial ? mergeMessages(current.filter((message) => message.local), data.messages) : mergeMessages(current, data.messages);
      rememberCursor(next);
      const last = next[next.length - 1];
      nextWaiting = data.waiting || Boolean(last?.local) || sendingRef.current > 0;
      return next;
    });
    setWaiting(nextWaiting);
    waitingRef.current = nextWaiting || sendingRef.current > 0;
    return waitingRef.current;
  }

  function schedulePoll() {
    window.clearTimeout(pollTimer.current);
    const delay = waitingRef.current || sendingRef.current > 0 ? CHAT_POLL_PENDING_MS : CHAT_POLL_IDLE_MS;
    pollTimer.current = window.setTimeout(() => {
      if (document.hidden) {
        schedulePoll();
        return;
      }
      void load(false).catch(() => undefined).finally(schedulePoll);
    }, delay);
  }

  useEffect(() => {
    const start = window.setTimeout(() => {
      void load(true)
        .catch((caught) => {
          setError(caught instanceof Error ? caught.message : "Could not open the chat.");
        })
        .finally(() => {
          setLoading(false);
          schedulePoll();
        });
    }, 0);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(pollTimer.current);
    };
    // The timer reschedules itself from the latest waiting state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (stickToBottom.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, waiting, streamText]);

  const lastMessage = messages[messages.length - 1];
  const waitingSince = lastMessage?.role === "member" ? new Date(lastMessage.createdAt).getTime() : null;

  useEffect(() => {
    if (waitingSince == null) return;
    const elapsed = Date.now() - waitingSince;
    const next = [CHAT_TYPING_MS, GROK_STALE_MS].map((at) => at - elapsed).filter((ms) => ms > 0);
    const timers = next.map((ms) => window.setTimeout(() => setClock(Date.now()), ms + 50));
    const now = window.setTimeout(() => setClock(Date.now()), 0);
    return () => {
      window.clearTimeout(now);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [waitingSince]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST", csrf: csrfToken });
    router.replace("/login");
    router.refresh();
  }

  function addFiles(incoming: File[]) {
    if (incoming.length === 0) return;
    const key = (item: File) => `${item.name}:${item.size}:${item.lastModified}`;
    const seen = new Set(files.map(key));
    const fresh = incoming.filter((item) => {
      if (seen.has(key(item))) return false;
      seen.add(key(item));
      return true;
    });
    const room = Math.max(0, MAX_FILES_PER_MESSAGE - files.length);
    const accepted = fresh.slice(0, room);
    if (accepted.length) setFiles((current) => [...current, ...accepted].slice(0, MAX_FILES_PER_MESSAGE));
    if (fresh.length > room) {
      setError(`Attach up to ${MAX_FILES_PER_MESSAGE} files per message. Send these, then attach the rest.`);
    } else {
      setError("");
    }
  }

  async function streamReply() {
    if (streamingRef.current) {
      replyAgain.current = true;
      return;
    }
    streamingRef.current = true;
    replyAgain.current = false;
    setReplyError("");
    setThinking(false);
    setStreamText("");
    let finished = false;
    let failed = false;
    try {
      const response = await fetch("/api/chat/reply", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        credentials: "same-origin",
      });
      if (!response.ok || !response.body) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new ApiError(response.status, data.error ?? "Could not get a reply.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let event: ReplyEvent;
          try {
            event = JSON.parse(line) as ReplyEvent;
          } catch {
            continue;
          }
          if (event.t === "thinking") setThinking(true);
          else if (event.t === "delta") {
            setThinking(false);
            setStreamText((current) => (current ?? "") + event.v);
          } else if (event.t === "done") {
            finished = true;
            stickToBottom.current = true;
            setMessages((current) => {
              const next = mergeMessages(current, [event.message]);
              rememberCursor(next);
              return next;
            });
            waitingRef.current = false;
            setWaiting(false);
          } else if (event.t === "skipped") {
            finished = true;
          } else if (event.t === "error") {
            finished = true;
            failed = true;
            setReplyError(event.error);
          }
        }
      }
      if (!finished) failed = true;
      if (!finished) setReplyError("The connection dropped before the reply finished. It may still appear in a moment; otherwise press Retry.");
    } catch (caught) {
      failed = true;
      setReplyError(caught instanceof Error ? caught.message : "Could not get a reply.");
    } finally {
      streamingRef.current = false;
      setStreamText(null);
      setThinking(false);
      const again = replyAgain.current && !failed;
      replyAgain.current = false;
      // A message sent while Grok was still answering gets its own reply next.
      void load(false)
        .catch(() => undefined)
        .then(() => {
          if (again) void streamReply();
        });
    }
  }

  async function onSubmit(event?: React.FormEvent) {
    event?.preventDefault();
    const text = body.trim();
    const chosen = files;
    if ((!text && chosen.length === 0) || pending) return;
    const tempId = `local-${crypto.randomUUID()}`;
    const optimistic: ChatMessage = {
      id: tempId,
      role: "member",
      body: text,
      createdAt: new Date().toISOString(),
      attachments: chosen.map((item, index) => ({
        id: `${tempId}-${index}`,
        fileName: item.name,
        mimeType: item.type || "application/octet-stream",
        sizeBytes: item.size,
      })),
      local: true,
    };
    stickToBottom.current = true;
    sendingRef.current += 1;
    waitingRef.current = true;
    setWaiting(true);
    setMessages((current) => [...current, optimistic]);
    setBody("");
    setFiles([]);
    setPending(true);
    setError("");
    schedulePoll();
    try {
      const uploadIds = chosen.length
        ? await stageFiles(chosen, csrfToken, user.id, (done, total, current) =>
            setUploadNote(current ? `Uploading ${done + 1} of ${total}: ${current}` : ""),
          )
        : [];
      const result = await api<{ message: ChatMessage; waiting: boolean; assistant?: AssistantMode }>("/api/chat", {
        method: "POST",
        csrf: csrfToken,
        body: { body: text, uploadIds },
      });
      cursor.current = result.message.id;
      setMessages((current) => {
        if (current.some((item) => item.id === result.message.id)) {
          return current.filter((item) => item.id !== tempId);
        }
        return current.map((item) => (item.id === tempId ? result.message : item));
      });
      setWaiting(true);
      waitingRef.current = true;
      if (result.assistant) setAssistant(result.assistant);
      if (result.assistant === "grok") void streamReply();
    } catch (caught) {
      setMessages((current) => {
        const next = current.filter((item) => item.id !== tempId);
        const last = next[next.length - 1];
        waitingRef.current = last?.role === "member" || sendingRef.current > 1;
        return next;
      });
      setWaiting(waitingRef.current);
      setBody(text);
      setFiles(chosen);
      setError(caught instanceof Error ? caught.message : "Could not send that message.");
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
      setUploadNote("");
      setPending(false);
      schedulePoll();
    }
  }

  return (
    <div className="flex h-dvh bg-background">
      <aside className="hidden w-64 shrink-0 md:flex">
        <AppMenu role={user.role} unread={unread} active="chat" onLogout={() => void logout()} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
        <Button type="button" variant="outline" size="icon" onClick={() => setNavOpen(true)} aria-label="Open menu">
          <Menu />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-serif text-lg leading-tight">Chat with {CHAT_ASSISTANT_NAME}</p>
        </div>
      </header>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8"
        onScroll={() => {
          const element = scroller.current;
          if (!element) return;
          stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
        }}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {loading ? (
            <div className="h-24 animate-pulse rounded-2xl bg-muted" />
          ) : messages.length === 0 ? (
            <div className="m-auto max-w-md py-16 text-center">
              <h2 className="font-serif text-3xl">Chat with {CHAT_ASSISTANT_NAME}</h2>
              <p className="mt-2 text-base leading-7 text-muted-foreground">
                Ask for a legal notice, agreement, petition, application or affidavit. Attach PDFs, Word files or photos of documents for context. Only you can see this thread.
              </p>
            </div>
          ) : (
            messages.map((message) => {
              const mine = message.role === "member";
              return (
                <article key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                  <div
                    className={
                      mine
                        ? "max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-3 text-primary-foreground"
                        : "max-w-[85%] rounded-2xl rounded-bl-md border border-[#e7c7be] bg-[#fff8f5] px-4 py-3"
                    }
                  >
                    <header className="flex items-baseline justify-between gap-3">
                      <p className={`text-xs font-semibold ${mine ? "text-primary-foreground/80" : "text-primary"}`}>
                        {mine ? "You" : CHAT_ASSISTANT_NAME}
                      </p>
                      <span className={`flex items-center gap-1 text-[11px] ${mine ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                        <time dateTime={message.createdAt}>{formatWhen(message.createdAt)}</time>
                        {mine ? <Receipt state={receipt(message, messages)} /> : null}
                      </span>
                    </header>
                    {message.body ? (
                      mine ? (
                        <p className="mt-1 text-[15px] leading-7 whitespace-pre-wrap">{message.body}</p>
                      ) : (
                        <div className="mt-1">
                          <MarkdownBody text={message.body} />
                          <div className="mt-2 flex justify-end">
                            <CopyButton text={message.body} />
                          </div>
                        </div>
                      )
                    ) : null}
                    {message.attachments.length > 0 ? (
                      <ul className="mt-2 flex flex-col gap-1">
                        {message.attachments.map((item) => (
                          <li key={item.id}>
                            {message.local ? (
                              <span className="inline-flex max-w-full items-center gap-2 text-sm">
                                <FileText className="size-4 shrink-0" />
                                <span className="truncate">{item.fileName}</span>
                              </span>
                            ) : (
                              <a
                                href={`/api/chat/files/${item.id}`}
                                className={`inline-flex max-w-full items-center gap-2 rounded-md px-2 py-1 text-sm underline-offset-2 hover:underline ${
                                  mine ? "bg-primary-foreground/10" : "bg-background"
                                }`}
                              >
                                <FileText className="size-4 shrink-0" />
                                <span className="truncate">{item.fileName}</span>
                                <span className="shrink-0 opacity-70">{formatBytes(item.sizeBytes)}</span>
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
          {streamText !== null && waitingSince != null ? (
            <article className="flex justify-start" aria-live="polite">
              <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-[#e7c7be] bg-[#fff8f5] px-4 py-3">
                <p className="text-xs font-semibold text-primary">{CHAT_ASSISTANT_NAME}</p>
                {streamText ? (
                  <div className="mt-1">
                    <MarkdownBody text={streamText} />
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">{thinking ? "Thinking through the matter…" : "Reading your message…"}</p>
                )}
              </div>
            </article>
          ) : null}
          {replyError && waitingSince != null && streamText === null ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <span className="min-w-0 flex-1">{replyError}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void streamReply()}>
                <RotateCcw />
                Retry
              </Button>
            </div>
          ) : waitingSince != null && streamText === null ? (
            assistant === "grok" && clock - waitingSince >= GROK_STALE_MS ? (
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" role="status">
                <span>No reply yet.</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void streamReply()}>
                  <RotateCcw />
                  Get a reply
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground" role="status">
                {clock - waitingSince < CHAT_TYPING_MS
                  ? `${CHAT_ASSISTANT_NAME} is typing...`
                  : `${CHAT_ASSISTANT_NAME} will reply shortly`}
              </p>
            )
          ) : null}
          <div ref={bottom} />
        </div>
      </div>
      <form
        onSubmit={onSubmit}
        className={`border-t border-border bg-card px-4 py-3 sm:px-8 ${dragging ? "bg-muted" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles([...event.dataTransfer.files]);
        }}
      >
        <div className="mx-auto max-w-3xl">
          <label htmlFor="chat-body" className="sr-only">
            Message {CHAT_ASSISTANT_NAME}
          </label>
          <Textarea
            id="chat-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={`Message ${CHAT_ASSISTANT_NAME}`}
            rows={3}
            maxLength={20000}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void onSubmit();
              }
            }}
          />
          {files.length > 0 ? (
            <div className="mt-2">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {files.length} of {MAX_FILES_PER_MESSAGE} files attached
                </span>
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => setFiles([])}>
                  Remove all
                </button>
              </div>
              <ul className="mt-1 flex flex-wrap gap-2" aria-label="Attached files">
                {files.map((item, index) => (
                  <li
                    key={`${item.name}-${item.size}-${item.lastModified}-${index}`}
                    className="flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-xs"
                  >
                    <FileText className="size-3 shrink-0" />
                    <span className="max-w-40 truncate" title={item.name}>
                      {item.name}
                    </span>
                    <span className="shrink-0 opacity-70">{formatBytes(item.size)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {uploadNote ? (
            <p role="status" className="mt-2 text-xs text-muted-foreground">
              {uploadNote}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
              <Paperclip className="size-4" />
              {files.length > 0 ? "Add more files" : "Attach files"}
              <span className="hidden text-xs sm:inline">(up to {MAX_FILES_PER_MESSAGE}, select several at once)</span>
              <input
                type="file"
                className="sr-only"
                accept={ACCEPT}
                multiple
                onChange={(event) => {
                  addFiles([...(event.target.files ?? [])]);
                  event.target.value = "";
                }}
              />
            </label>
            <Button type="submit" disabled={pending || (body.trim().length === 0 && files.length === 0)}>
              <Send />
              {pending ? "Sending…" : "Send"}
            </Button>
          </div>
        </div>
      </form>
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-[min(100%,16rem)] border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
          <SheetHeader className="sr-only">
            <SheetTitle>Menu</SheetTitle>
          </SheetHeader>
          <AppMenu
            role={user.role}
            unread={unread}
            active="chat"
            onLogout={() => void logout()}
            onNavigate={() => setNavOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
