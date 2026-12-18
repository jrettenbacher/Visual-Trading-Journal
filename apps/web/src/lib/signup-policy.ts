/**
 * Konten dürfen nur für ausdrücklich erlaubte E-Mail-Adressen angelegt werden
 * (ALLOWED_SIGNUP_EMAILS, kommagetrennt). Ist die Liste leer, ist die
 * Registrierung geschlossen.
 */
export function parseAllowedEmails(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isSignupAllowed(email: string, allowed: Set<string>): boolean {
  return allowed.has(email.trim().toLowerCase());
}
