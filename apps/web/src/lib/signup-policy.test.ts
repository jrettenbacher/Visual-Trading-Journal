import { describe, expect, it } from "vitest";
import { isSignupAllowed, parseAllowedEmails } from "./signup-policy";

describe("Registrierung", () => {
  it("erlaubt nur gelistete Adressen, ohne Groß-/Kleinschreibung", () => {
    const allowed = parseAllowedEmails(" Joerg@Example.com , zweite@example.com,");
    expect(isSignupAllowed("joerg@example.com", allowed)).toBe(true);
    expect(isSignupAllowed("ZWEITE@example.com ", allowed)).toBe(true);
    expect(isSignupAllowed("fremd@example.com", allowed)).toBe(false);
  });

  it("ist ohne Liste geschlossen", () => {
    expect(isSignupAllowed("joerg@example.com", parseAllowedEmails(undefined))).toBe(false);
  });
});
