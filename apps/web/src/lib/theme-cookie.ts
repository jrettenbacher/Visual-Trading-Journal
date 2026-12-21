/**
 * Anzeige-Thema; gilt für Bildschirm, gedruckt wird immer hell.
 * "auto" folgt der Einstellung des Betriebssystems (prefers-color-scheme).
 */
export type Theme = "dark" | "light" | "auto";

export const THEMES: readonly Theme[] = ["dark", "light", "auto"];

export const THEME_COOKIE = "vtj-theme";

/** Beträge verstecken (z. B. für Bildschirmfotos oder geteilte Bildschirme). */
export const HIDE_AMOUNTS_COOKIE = "vtj-hide-amounts";

export function isTheme(v: string | undefined): v is Theme {
  return THEMES.includes(v as Theme);
}
