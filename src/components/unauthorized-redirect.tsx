"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { setUnauthorizedHandler } from "@/lib/client-api";

export function UnauthorizedRedirect() {
  const router = useRouter();
  useEffect(() => {
    setUnauthorizedHandler(() => {
      router.replace("/login");
      router.refresh();
    });
    return () => setUnauthorizedHandler(null);
  }, [router]);
  return null;
}
