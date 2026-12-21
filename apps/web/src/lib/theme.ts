import { cookies } from "next/headers";
import { THEME_COOKIE, type Theme } from "./theme-cookie";

/** Gewähltes Thema aus dem Cookie, Standard dunkel. */
export async function getTheme(): Promise<Theme> {
  return (await cookies()).get(THEME_COOKIE)?.value === "light" ? "light" : "dark";
}
