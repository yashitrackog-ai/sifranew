import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";

import { ChatApp } from "@/components/chat-app";
import { StartupError } from "@/components/startup-error";
import { CHAT_ASSISTANT_NAME } from "@/lib/constants";
import { getCurrentUser } from "@/lib/current-user";

export const metadata: Metadata = { title: `Chat with ${CHAT_ASSISTANT_NAME}` };

export default async function ChatPage() {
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
  return <ChatApp user={session.user} csrfToken={session.csrfToken} />;
}
