import { cookies } from "next/headers";
import { HIDE_AMOUNTS_COOKIE, isTheme, THEME_COOKIE, type Theme } from "./theme-cookie";

export interface ViewPrefs {
  theme: Theme;
  hideAmounts: boolean;
}

/** Ansicht aus den Cookies: Thema (Standard dunkel) und ob Beträge versteckt sind. */
export async function getViewPrefs(): Promise<ViewPrefs> {
  const jar = await cookies();
  const theme = jar.get(THEME_COOKIE)?.value;
  return {
    theme: isTheme(theme) ? theme : "dark",
    hideAmounts: jar.get(HIDE_AMOUNTS_COOKIE)?.value === "1",
  };
}
