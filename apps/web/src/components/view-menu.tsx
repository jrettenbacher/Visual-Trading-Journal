"use client";

import { useEffect, useRef, useState } from "react";
import { HIDE_AMOUNTS_COOKIE, THEME_COOKIE, type Theme } from "@/lib/theme-cookie";

const THEME_LABEL: Record<Theme, string> = {
  dark: "Dunkel",
  light: "Hell",
  auto: "Automatisch",
};

const THEME_HINT: Record<Theme, string> = {
  dark: "Dunkles Thema",
  light: "Helles Thema, auch für Export und Druck",
  auto: "Folgt der Einstellung des Betriebssystems",
};

function remember(name: string, value: string) {
  // biome-ignore lint/suspicious/noDocumentCookie: einfaches Präferenz-Cookie ohne Server-Roundtrip
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * Menü "Ansicht" in der Kopfzeile wie in der Referenz-App: Thema
 * Dunkel/Hell/Automatisch und "Beträge verstecken". Wirkt sofort am
 * <html>-Element und wird ein Jahr im Cookie gemerkt, damit der Server die
 * Seite gleich richtig rendert.
 */
export function ViewMenu({
  theme: initialTheme,
  hideAmounts: initialHide,
}: {
  theme: Theme;
  hideAmounts: boolean;
}) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [hide, setHide] = useState(initialHide);
  const ref = useRef<HTMLDetailsElement>(null);

  // Menü schließen bei Klick daneben oder Escape.
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) {
        el.open = false;
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  const chooseTheme = (t: Theme) => {
    document.documentElement.dataset.theme = t;
    remember(THEME_COOKIE, t);
    setTheme(t);
  };
  const toggleHide = () => {
    const next = !hide;
    if (next) document.documentElement.dataset.hideAmounts = "";
    else delete document.documentElement.dataset.hideAmounts;
    remember(HIDE_AMOUNTS_COOKIE, next ? "1" : "0");
    setHide(next);
  };

  return (
    <details ref={ref} className="relative" data-testid="view-menu">
      <summary className="cursor-pointer list-none rounded border border-border-strong px-3 py-1 hover:border-gold hover:text-ink">
        Ansicht
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-56 space-y-3 rounded border border-border bg-nav p-3 text-xs shadow-float">
        <fieldset className="space-y-1">
          <legend className="mb-1 text-muted">Thema</legend>
          {(Object.keys(THEME_LABEL) as Theme[]).map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2" title={THEME_HINT[t]}>
              <input
                type="radio"
                name="vtj-theme"
                value={t}
                checked={theme === t}
                onChange={() => chooseTheme(t)}
                className="accent-gold"
              />
              {THEME_LABEL[t]}
            </label>
          ))}
        </fieldset>
        <label
          className="flex cursor-pointer items-center gap-2 border-t border-border pt-3"
          title="Beträge durch ••• ersetzen, z. B. für Bildschirmfotos; Prozente und Stückzahlen bleiben sichtbar"
        >
          <input
            type="checkbox"
            checked={hide}
            onChange={toggleHide}
            className="accent-gold"
            data-testid="hide-amounts"
          />
          Beträge verstecken
        </label>
      </div>
    </details>
  );
}
