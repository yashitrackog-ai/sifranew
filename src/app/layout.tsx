import type { Metadata, Viewport } from "next";
import { Fraunces, Source_Sans_3 } from "next/font/google";

import { Toaster } from "@/components/ui/sonner";
import { UnauthorizedRedirect } from "@/components/unauthorized-redirect";

import "./globals.css";

const sourceSans = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-source",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
});

export const metadata: Metadata = {
  title: {
    default: "XENIUM Platform",
    template: "%s · XENIUM Platform",
  },
  description: "Private filing desk. Members submit a case and sifra returns the draft in the same thread.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#17202b",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sourceSans.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="min-h-full bg-background font-sans text-foreground">
        {children}
        <UnauthorizedRedirect />
        <Toaster position="top-center" />
      </body>
    </html>
  );
}
