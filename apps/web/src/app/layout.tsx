import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTheme } from "@/lib/theme";
import "./globals.css";

// Jede Seite wird dynamisch gerendert, damit sie die CSP-Nonce aus dem Proxy bekommt.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Visual Trading Journal",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = await getTheme();
  return (
    <html lang="de" data-theme={theme}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
