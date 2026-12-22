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
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("link", { name: "Positionen" }).click();
  await expect(page).toHaveURL(/\/positionen$/);

  // Flex-Verbindung anlegen: Eingaben werden geprüft, der Token verschlüsselt gespeichert
  // und das Laden der Historie für den Worker eingeplant.
  await nav.getByRole("link", { name: "Verbindungen" }).click();
  await expect(page.getByRole("heading", { name: "IBKR-Verbindungen" })).toBeVisible();
  await page.getByLabel("Name").fill("E2E-Depot");
  await page.getByLabel("Flex-Token").fill("abc");
  await page.getByLabel(/Query-ID der Activity/).fill("123456");
  await page.getByRole("button", { name: "Verbindung speichern" }).click();
  await expect(page.getByTestId("form-error")).toContainText("markierten Felder");

  const token = "123456789012345678901234";
  await page.getByLabel("Flex-Token").fill(token);
  await page.getByRole("button", { name: "Verbindung speichern" }).click();
  await expect(page.getByRole("heading", { name: "E2E-Depot" })).toBeVisible();
  await expect(page.getByTestId("backfill-progress")).toContainText("ersten Import");

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL ?? "postgres://vtj:vtj@localhost:5432/vtj",
  });
  try {
    const { rows } = await pool.query(
      `select c.id, c.token_ciphertext from flex_connection c join "user" u on u.id = c.user_id where u.email = $1`,
      [email],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].token_ciphertext).not.toContain(token);
    const jobs = await pool.query(
      `select data from pgboss.job where name = 'flex-sync' and data->>'connectionId' = $1`,
      [rows[0].id],
    );
    expect(jobs.rows[0]?.data).toMatchObject({ mode: "backfill", trigger: "user" });

    // Bearbeiten: Name und Beginn der Historie ändern.
    await page.getByText("Verbindung bearbeiten", { exact: true }).click();
    const edit = page.locator("details", { hasText: "Verbindung bearbeiten" });
    await edit.getByLabel("Name").fill("E2E-GmbH");
    await edit.getByLabel("Historie ab").fill("2022-01-01");
    await edit.getByRole("button", { name: "Änderungen speichern" }).click();
    await expect(page.getByRole("heading", { name: "E2E-GmbH" })).toBeVisible();
    const edited = await pool.query(
      "select label, history_start::text from flex_connection where id = $1",
      [rows[0].id],
    );
    expect(edited.rows[0]).toEqual({ label: "E2E-GmbH", history_start: "2022-01-01" });

    // Löschen nur mit Bestätigung.
    await page.getByText("Verbindung löschen", { exact: true }).click();
    const del = page
      .locator("details")
      .filter({ has: page.getByText("Verbindung löschen", { exact: true }) });
    await del.getByLabel("Ja, diese Verbindung löschen").check();
    await del.getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByRole("heading", { name: "E2E-GmbH" })).toHaveCount(0);
    const left = await pool.query("select count(*)::int as n from flex_connection where id = $1", [
      rows[0].id,
    ]);
    expect(left.rows[0].n).toBe(0);
  } finally {
    await pool.end();
  }
});
