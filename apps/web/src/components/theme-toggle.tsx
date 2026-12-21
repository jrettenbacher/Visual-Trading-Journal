"use client";

import { useState } from "react";
import { THEME_COOKIE, type Theme } from "@/lib/theme-cookie";

/**
 * Umschalter Dunkel/Hell. Setzt das Thema sofort am <html>-Element und merkt
 * es sich ein Jahr im Cookie, damit der Server die Seite gleich richtig rendert.
 */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => {
        document.documentElement.dataset.theme = next;
        // biome-ignore lint/suspicious/noDocumentCookie: einfaches Präferenz-Cookie ohne Server-Roundtrip
        document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        setTheme(next);
      }}
      aria-label={next === "light" ? "Helles Thema" : "Dunkles Thema"}
      title={next === "light" ? "Helles Thema (Export und Druck)" : "Dunkles Thema"}
      className="rounded border border-border-strong px-3 py-1 hover:border-gold hover:text-ink"
    >
      {next === "light" ? "Hell" : "Dunkel"}
    </button>
  );
}
