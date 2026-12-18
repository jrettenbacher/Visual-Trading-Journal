import { expect, type Page, test } from "@playwright/test";
import { TOTP } from "otpauth";
import pg from "pg";

const email = "e2e@example.com";
const password = "ein-langes-test-passwort";

function totpCode(secret: string): string {
  return new TOTP({ secret, digits: 6, period: 30 }).generate();
}

/** Wartet bis zum nächsten 30-Sekunden-Fenster, damit ein Code nicht doppelt genutzt wird. */
async function nextTotpWindow(page: Page) {
  const remaining = 30_000 - (Date.now() % 30_000);
  await page.waitForTimeout(remaining + 500);
}

test.beforeAll(async () => {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL ?? "postgres://vtj:vtj@localhost:5432/vtj",
  });
  await pool.query(`delete from "user" where email = any($1)`, [[email, "fremd@example.com"]]);
  await pool.query(`delete from rate_limit`);
  await pool.end();
});

test("ohne Anmeldung geht es zum Login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("nicht freigegebene Adressen können sich nicht registrieren", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Name").fill("Fremd");
  await page.getByLabel("E-Mail").fill("fremd@example.com");
  await page.getByLabel(/Passwort/).fill(password);
  await page.getByRole("button", { name: "Registrieren" }).click();
  await expect(page.getByTestId("form-error")).toContainText("keine Registrierung freigegeben");
});

test("Registrierung, Pflicht-2FA und Login mit TOTP", async ({ page }) => {
  test.setTimeout(120_000);

  await page.goto("/signup");
  await page.getByLabel("Name").fill("E2E");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel(/Passwort/).fill(password);
  await page.getByRole("button", { name: "Registrieren" }).click();

  // Ohne 2FA kein Zugriff auf die App
  await expect(page).toHaveURL(/\/setup-2fa$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup-2fa$/);

  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Weiter" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())?.trim() ?? "";
  expect(secret).not.toBe("");
  await page.getByLabel("6-stelliger Code").fill(totpCode(secret));
  await page.getByRole("button", { name: "Aktivieren" }).click();

  await expect(page.getByRole("heading", { name: "Wiederherstellungscodes" })).toBeVisible();
  await page.getByRole("button", { name: /Codes gesichert/ }).click();
  await expect(page.getByTestId("user-email")).toHaveAttribute("data-email", email);

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(/\/two-factor$/);

  await page.getByLabel(/Code/).fill("000000");
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(page.getByTestId("form-error")).toContainText("Code ungültig");

  await nextTotpWindow(page);
  await page.getByLabel(/Code/).fill(totpCode(secret));
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(page.getByTestId("user-email")).toHaveAttribute("data-email", email);
  await expect(page.getByRole("heading", { name: "Depotübersicht" })).toBeVisible();
  await page.getByRole("link", { name: "Positionen" }).click();
  await expect(page).toHaveURL(/\/positionen$/);
});
