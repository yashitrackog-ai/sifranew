import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";

import { LoginForm } from "@/components/login-form";
import { StartupError } from "@/components/startup-error";
import { getCurrentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  let session: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    session = await getCurrentUser();
  } catch (error) {
    unstable_rethrow(error);
    return (
      <StartupError
        message={error instanceof Error ? error.message : "The desk could not reach its database."}
      />
    );
  }
  if (session) redirect("/chat");
  return <LoginForm />;
}
