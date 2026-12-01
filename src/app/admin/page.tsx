import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";

import { AdminApp } from "@/components/admin-app";
import { StartupError } from "@/components/startup-error";
import { getCurrentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: "People" };

export default async function AdminPage() {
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
  if (!session) redirect("/login");
    if (session.user.role !== "ADMIN") redirect("/chat");
  return <AdminApp user={session.user} csrfToken={session.csrfToken} />;
}
