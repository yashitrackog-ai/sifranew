"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/client-api";

export function LoginForm() {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api("/api/auth/login", { body: { loginId, password } });
      router.replace("/chat");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign-in failed.");
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.1fr_0.9fr]">
      <section className="relative hidden flex-col justify-between bg-sidebar px-12 py-12 text-sidebar-foreground lg:flex">
        <p className="font-serif text-2xl tracking-tight">XENIUM Platform</p>
        <div>
          <h1 className="max-w-md font-serif text-5xl leading-[1.05] font-medium">
            Court filings, drafted and returned in one thread.
          </h1>
          <p className="mt-6 max-w-sm text-base leading-7 text-sidebar-foreground/75">
            Joint case management reports, 26(f) reports, and scheduling orders stay with the person who filed them.
          </p>
        </div>
        <p className="text-sm text-sidebar-foreground/60">Private to this office. No public signup.</p>
      </section>
      <section className="flex flex-col justify-center px-6 py-16 sm:px-12">
        <p className="font-serif text-xl lg:hidden">XENIUM Platform</p>
        <h2 className="mt-6 font-serif text-4xl text-foreground lg:mt-0">Sign in</h2>
        <p className="mt-3 max-w-sm text-base leading-7 text-muted-foreground">
          Use the login ID your administrator issued. Accounts are not open for self-registration.
        </p>
        <form onSubmit={onSubmit} className="mt-8 max-w-sm space-y-4">
          <div className="space-y-2">
            <Label htmlFor="loginId">Login ID</Label>
            <Input
              id="loginId"
              name="loginId"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={loginId}
              onChange={(event) => setLoginId(event.target.value)}
              required
              minLength={3}
              maxLength={254}
            />
            <p className="text-xs text-muted-foreground">An email address works as a login ID.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </section>
    </main>
  );
}
