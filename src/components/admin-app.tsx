"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "lucide-react";

import { AppMenu, useChatUnread } from "@/components/chat-nav";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/client-api";
import type { MemberView, PublicUser, Role } from "@/lib/types";

export function AdminApp({ user, csrfToken }: { user: PublicUser; csrfToken: string }) {
  const [members, setMembers] = useState<MemberView[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editor, setEditor] = useState<{ member: MemberView; mode: "password" | "login" } | null>(null);
  const router = useRouter();
  const chatUnread = useChatUnread();
  const [navOpen, setNavOpen] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await api<{ members: MemberView[] }>("/api/admin/members");
      setMembers(data.members);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load accounts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function logout() {
    await api("/api/auth/logout", { method: "POST", csrf: csrfToken });
    router.replace("/login");
    router.refresh();
  }

  async function toggleDisabled(member: MemberView) {
    setError("");
    try {
      await api(`/api/admin/members/${member.id}`, {
        method: "PATCH",
        csrf: csrfToken,
        body: { disabled: !member.disabled },
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update that account.");
    }
  }

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="hidden w-64 shrink-0 md:flex">
        <AppMenu role={user.role} unread={chatUnread} active="admin" onLogout={() => void logout()} />
      </aside>
      <div className="min-w-0 flex-1">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
        <Button type="button" variant="outline" size="icon" onClick={() => setNavOpen(true)} aria-label="Open menu">
          <Menu />
        </Button>
        <p className="font-serif text-lg">Admin</p>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-8">
        <div className="mb-4">
          <h1 className="font-serif text-xl">People</h1>
          <p className="text-sm text-muted-foreground">Accounts are created here. There is no self-signup.</p>
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Signed in as {user.displayName}</p>
          <Button type="button" onClick={() => setCreating(true)}>
            Add person
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {loading ? (
          <div className="mt-6 h-40 animate-pulse rounded-lg bg-muted" />
        ) : (
          <ul className="mt-6 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {members.map((member) => (
              <li key={member.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {member.displayName}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      {member.role === "ADMIN" ? "Admin" : "Member"}
                      {member.disabled ? " · Disabled" : ""}
                      {member.id === user.id ? " · You" : ""}
                    </span>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{member.loginId}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditor({ member, mode: "password" })}>
                    Reset password
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditor({ member, mode: "login" })}>
                    Change ID
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void toggleDisabled(member)}
                    disabled={member.id === user.id}
                  >
                    {member.disabled ? "Enable" : "Disable"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
      <CreateMemberDialog
        open={creating}
        csrfToken={csrfToken}
        onOpenChange={setCreating}
        onCreated={() => {
          setCreating(false);
          void load();
        }}
      />
      <EditMemberDialog
        key={editor ? `${editor.member.id}:${editor.mode}` : "closed"}
        editor={editor}
        csrfToken={csrfToken}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        onSaved={(signedOut) => {
          setEditor(null);
          if (signedOut) {
            router.replace("/login");
            router.refresh();
          } else {
            void load();
          }
        }}
      />
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-[min(100%,16rem)] border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
          <SheetHeader className="sr-only">
            <SheetTitle>Menu</SheetTitle>
          </SheetHeader>
          <AppMenu
            role={user.role}
            unread={chatUnread}
            active="admin"
            onLogout={() => void logout()}
            onNavigate={() => setNavOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function CreateMemberDialog({
  open,
  onOpenChange,
  csrfToken,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  csrfToken: string;
  onCreated: () => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("MEMBER");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api("/api/admin/members", {
        method: "POST",
        csrf: csrfToken,
        body: { displayName, loginId, password, role },
      });
      setDisplayName("");
      setLoginId("");
      setPassword("");
      setRole("MEMBER");
      setPending(false);
      onCreated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create that account.");
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl">Add person</DialogTitle>
          <DialogDescription>They sign in with this login ID and password. Nothing is emailed.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="displayName">Name</Label>
            <Input id="displayName" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="newLoginId">Login ID</Label>
            <Input
              id="newLoginId"
              value={loginId}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setLoginId(event.target.value)}
              required
              minLength={3}
              maxLength={254}
            />
            <p className="text-xs text-muted-foreground">An email address works as a login ID.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="newPassword">Password</Label>
            <Input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={10}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="role">Role</Label>
            <select
              id="role"
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-base"
            >
              <option value="MEMBER">Member</option>
              <option value="ADMIN">Admin</option>
            </select>
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Create account"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditMemberDialog({
  editor,
  csrfToken,
  onOpenChange,
  onSaved,
}: {
  editor: { member: MemberView; mode: "password" | "login" } | null;
  csrfToken: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (signedOut: boolean) => void;
}) {
  const [value, setValue] = useState(editor?.mode === "login" ? editor.member.loginId : "");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editor) return;
    setPending(true);
    setError("");
    try {
      const body = editor.mode === "password" ? { password: value } : { loginId: value };
      const result = await api<{ signedOut: boolean }>(`/api/admin/members/${editor.member.id}`, {
        method: "PATCH",
        csrf: csrfToken,
        body,
      });
      onSaved(result.signedOut);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update that account.");
      setPending(false);
    }
  }

  return (
    <Dialog open={Boolean(editor)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl">
            {editor?.mode === "password" ? "Reset password" : "Change login ID"}
          </DialogTitle>
          <DialogDescription>
            {editor ? editor.member.displayName : ""}
            {editor?.mode === "password" ? ". Their current sessions end immediately." : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="editValue">{editor?.mode === "password" ? "New password" : "Login ID"}</Label>
            <Input
              id="editValue"
              type={editor?.mode === "password" ? "password" : "text"}
              autoComplete={editor?.mode === "password" ? "new-password" : "off"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              required
              minLength={editor?.mode === "password" ? 10 : 3}
              maxLength={editor?.mode === "password" ? 200 : 254}
            />
            {editor?.mode === "login" ? (
              <p className="text-xs text-muted-foreground">An email address works as a login ID.</p>
            ) : null}
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
