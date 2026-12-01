"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";
import { CHAT_ASSISTANT_NAME, CHAT_POLL_IDLE_MS } from "@/lib/constants";
import type { Role } from "@/lib/types";

export function useChatUnread() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let stop = false;
    async function tick() {
      try {
        const data = await api<{ unreadCount: number }>("/api/chat?summary=1");
        if (!stop) setUnread(data.unreadCount);
      } catch {
        /* The rest of the desk still works if this poll fails. */
      }
    }
    const start = window.setTimeout(() => {
      void tick();
    }, 0);
    const poll = window.setInterval(() => {
      if (!document.hidden) void tick();
    }, CHAT_POLL_IDLE_MS);
    return () => {
      stop = true;
      window.clearTimeout(start);
      window.clearInterval(poll);
    };
  }, []);
  return unread;
}

export function AppMenu({
  role,
  unread,
  active,
  onLogout,
  onNavigate,
}: {
  role: Role;
  unread: number;
  active: "chat" | "admin" | "assistant";
  onLogout: () => void;
  onNavigate?: () => void;
}) {
  const item = "rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent";
  const current = "bg-sidebar-accent text-sidebar-foreground";
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="px-5 pt-5 pb-4">
        <p className="font-serif text-xl">XENIUM Platform</p>
      </div>
      <nav className="flex flex-col gap-1 px-3">
        <Link
          href="/chat"
          onClick={onNavigate}
          className={`${item} ${active === "chat" ? current : ""}`}
          aria-current={active === "chat" ? "page" : undefined}
        >
          Chat with {CHAT_ASSISTANT_NAME}
          {unread > 0 ? (
            <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
              {unread}
              <span className="sr-only"> unread from {CHAT_ASSISTANT_NAME}</span>
            </span>
          ) : null}
        </Link>
        {role === "ADMIN" ? (
          <Link
            href="/admin"
            onClick={onNavigate}
            className={`${item} ${active === "admin" ? current : ""}`}
            aria-current={active === "admin" ? "page" : undefined}
          >
            People
          </Link>
        ) : null}
        {role === "ADMIN" ? (
          <Link
            href="/admin/assistant"
            onClick={onNavigate}
            className={`${item} ${active === "assistant" ? current : ""}`}
            aria-current={active === "assistant" ? "page" : undefined}
          >
            Assistant settings
          </Link>
        ) : null}
      </nav>
      <div className="mt-auto p-3">
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
          onClick={onLogout}
        >
          <LogOut />
          Sign out
        </Button>
      </div>
    </div>
  );
}
