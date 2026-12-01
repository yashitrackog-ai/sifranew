import { redirect, unstable_rethrow } from "next/navigation";

import { getCurrentUser } from "@/lib/current-user";

export default async function DeskPage() {
  try {
    const session = await getCurrentUser();
    redirect(session ? "/chat" : "/login");
  } catch (error) {
    unstable_rethrow(error);
    redirect("/login");
  }
}
