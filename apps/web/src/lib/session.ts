import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";

/**
 * Liefert die Sitzung eines angemeldeten Nutzers mit aktiver 2FA.
 * Ohne Sitzung geht es zum Login, ohne 2FA zur Einrichtung: 2FA ist Pflicht.
 */
export async function requireUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  if (!session.user.twoFactorEnabled) redirect("/setup-2fa");
  return session;
}
