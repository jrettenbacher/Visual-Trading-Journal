import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { TOTP } from "otpauth";
import pg from "pg";

/**
 * Oberfläche mit synthetischen Flex-Daten: Registrierung mit 2FA, Import der
 * Fixtures über den Worker-Befehl `import-file`, dann alle Bereiche.
 * Mit SCREENSHOT_DIR werden Bildschirmfotos der Seiten abgelegt.
 */

const email = "e2e-views@example.com";
const password = "ein-langes-test-passwort";
const databaseUrl = process.env.DATABASE_URL ?? "postgres://vtj:vtj@localhost:5432/vtj";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const shots = process.env.SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true });
}

/** Entfernt Nutzer, Depots und Rohdateien des Tests, damit DB-Tests danach dieselben Fixtures laden können. */
async function cleanup() {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const users = `select id from "user" where email = $1`;
  await pool.query(
    `delete from raw_statement where connection_id in (select id from flex_connection where user_id in (${users}))`,
    [email],
  );
  await pool.query(`delete from broker_account where user_id in (${users})`, [email]);
  await pool.query(`delete from "user" where email = $1`, [email]);
  await pool.query(`delete from rate_limit`);
  await pool.end();
}

test.beforeAll(cleanup);
test.afterAll(cleanup);

test("Depot, Positionen, Trades und Bar mit importierten Daten", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 1000 });

  await page.goto("/signup");
  await page.getByLabel("Name").fill("E2E Ansichten");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel(/Passwort/).fill(password);
  await page.getByRole("button", { name: "Registrieren" }).click();
  await expect(page).toHaveURL(/\/setup-2fa$/);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Weiter" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())?.trim() ?? "";
  await page
    .getByLabel("6-stelliger Code")
    .fill(new TOTP({ secret, digits: 6, period: 30 }).generate());
  await page.getByRole("button", { name: "Aktivieren" }).click();
  await page.getByRole("button", { name: /Codes gesichert/ }).click();
  await expect(page.getByTestId("user-email")).toHaveAttribute("data-email", email);

  execFileSync(
    "pnpm",
    [
      "--filter",
      "@vtj/worker",
      "exec",
      "tsx",
      "src/index.ts",
      "import-file",
      email,
      resolve(root, "fixtures/flex/synthetic/wheel-campaign.xml"),
      resolve(root, "fixtures/flex/synthetic/single-account.xml"),
    ],
    { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "inherit" },
  );

  // Depotübersicht
  await page.goto("/");
  await expect(page.getByTestId("kpi-strip").first()).toBeVisible();
  await expect(page.getByTestId("capital-overview")).toContainText("Gebundenes Kapital");
  await expect(page.getByText("Hebel", { exact: true }).first()).toBeVisible();
  await shot(page, "depot-uebersicht");

  // Depot wählen: das Wheel-Depot hat RUT und ABC.
  const depot = page.getByLabel("Depot");
  const options = await depot.locator("option").allTextContents();
  expect(options).toContain("Alle Depots");
  await depot.selectOption({ label: "Alle Depots" });
  await expect(depot).toHaveValue("all");

  // Rendite & Cashflow
  await page.getByRole("link", { name: "Rendite & Cashflow" }).click();
  await expect(page.getByTestId("period-report")).toBeVisible();
  await shot(page, "depot-rendite");

  // Positionen
  await page.goto("/positionen");
  const open = page.getByTestId("open-positions");
  await expect(open).toContainText("RUT");
  await expect(open).toContainText("Summe");
  await shot(page, "positionen-offen");

  await page.getByRole("link", { name: "Abgeschlossene Positionen" }).click();
  await expect(page.getByTestId("closed-positions")).toBeVisible();
  await shot(page, "positionen-abgeschlossen");

  await page.getByRole("link", { name: "Währungs-Positionen" }).click();
  await expect(page.getByTestId("currency-positions")).toBeVisible();
  await shot(page, "positionen-waehrungen");

  // Trades: Suche und Umschalten der Anzeigewährung
  await page.getByRole("link", { name: "Trades", exact: true }).click();
  const trades = page.getByTestId("order-table");
  await expect(trades).toContainText("Verfallen");
  await page.getByLabel("Anzeigewährung").selectOption("USD");
  await expect(page.getByLabel("Anzeigewährung")).toHaveValue("USD");
  await expect(trades.locator("tfoot")).toContainText("$");
  await shot(page, "trades");
  await page.getByLabel("Suche").fill("RUT");
  await page.getByLabel("Suche").press("Enter");
  await expect(page).toHaveURL(/q=RUT/);
  await expect(trades).not.toContainText("ABC:");

  // Bar
  await page.getByRole("link", { name: "Bar", exact: true }).click();
  await expect(page.getByTestId("cash-table")).toBeVisible();
  await shot(page, "bar");
});
