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

async function shot(page: Page, name: string, fullPage = true) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: resolve(shots, `${name}.png`), fullPage });
}

/** Entfernt Nutzer, Depots und Rohdateien des Tests, damit DB-Tests danach dieselben Fixtures laden können. */
async function cleanup() {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const users = `select id from "user" where email = any($1)`;
  const emails = [email];
  await pool.query(
    `delete from raw_statement where connection_id in (select id from flex_connection where user_id in (${users}))`,
    [emails],
  );
  await pool.query(`delete from broker_account where user_id in (${users})`, [emails]);
  await pool.query(`delete from "user" where email = any($1)`, [emails]);
  await pool.query(`delete from rate_limit`);
  await pool.query(`delete from market_quote`);
  await pool.end();
}

/** Legt den Kurs des Fonds IWM ab, den sonst der Worker von Twelve Data holt. */
async function setFundQuote(price: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  await pool.query(
    `insert into market_quote (symbol, price, currency, quoted_at) values ('IWM', $1, 'USD', now())`,
    [price],
  );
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
      resolve(root, "fixtures/flex/synthetic/missing-expiry.xml"),
      resolve(root, "fixtures/flex/synthetic/lot-methods.xml"),
    ],
    { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "inherit" },
  );

  // Depotübersicht
  await page.goto("/");
  await expect(page.getByTestId("kpi-strip").first()).toBeVisible();
  await expect(page.getByTestId("capital-overview")).toContainText("Gebundenes Kapital");
  await expect(page.getByText("Hebel", { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("hint").first()).toBeVisible();
  await expect(page.getByTestId("leverage-advice")).toBeVisible();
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
  await expect(page.getByTestId("period-report")).toContainText("Implizite Währungsumwandlungen");
  await shot(page, "depot-rendite");

  // Positionen
  await page.goto("/positionen");
  const open = page.getByTestId("open-positions");
  await expect(open).toContainText("RUT");
  await expect(open).toContainText("Summe");
  await expect(page.getByTestId("recently-closed")).toBeVisible();
  // Lücken-Depot: angenommene Verfälle und Abweichung der Aktie GHI zu IBKR
  const diffs = page.getByTestId("ibkr-diffs");
  await expect(diffs).toContainText("weicht vom letzten IBKR-Bericht");
  await expect(diffs).toContainText("2 Optionen ohne Verfallsbuchung als verfallen angenommen");

  // Indexstand: ohne Fondskurs leer, mit Kurs genähert
  await expect(open.getByTestId("index-level")).toHaveCount(0);
  await setFundQuote("267.59");
  await page.reload();
  const level = open.locator("tr", { hasText: "RUT" }).first().getByTestId("index-level");
  await expect(level).toContainText("2.691,96");
  await expect(level).toHaveAttribute("title", /Näherung.*IWM/);

  // Journal: Risikoklasse und Branche je Basiswert
  const rutRow = open.locator("tr", { hasText: "RUT" }).first();
  await rutRow.getByTestId("riskClass-button").click();
  await page.getByLabel("Risikoklasse für RUT").fill("index");
  await page.getByLabel("Risikoklasse für RUT").press("Enter");
  await expect(rutRow.getByTestId("riskClass-button")).toHaveText("Index");
  await rutRow.getByTestId("sector-button").click();
  await page.getByLabel("Branche für RUT").fill("Index");
  await page.getByLabel("Branche für RUT").press("Enter");
  await expect(rutRow.getByTestId("sector-button")).toHaveText("Index");
  await page.reload();
  await expect(
    open.locator("tr", { hasText: "RUT" }).first().getByTestId("riskClass-button"),
  ).toHaveText("Index");
  await shot(page, "positionen-offen");

  // Sortieren per Spaltenkopf und Summe der gewählten Zeilen
  await open.getByTestId("sort-profit").click();
  await expect(page).toHaveURL(/sort=-profit/);
  await expect(open.locator("th[aria-sort]")).toHaveAttribute("aria-sort", "descending");
  await open.getByTestId("sort-symbol").click();
  await expect(page).toHaveURL(/sort=symbol/);
  await expect(open.locator("th[aria-sort]")).toHaveAttribute("aria-sort", "ascending");
  await open.getByLabel("RUT auswählen").check();
  await expect(open.locator("tfoot")).toContainText("1 gewählt");
  await shot(page, "positionen-auswahl");
  await open.getByTestId("selection-count").click();
  await expect(open.locator("tfoot")).not.toContainText("gewählt");

  // Detailseite mit laufenden Summen; Kampagne manuell teilen und wieder zusammenführen
  await page.goto("/positionen/abgeschlossen");
  await page.getByTestId("closed-positions").getByRole("link", { name: "XYZ" }).first().click();
  await expect(page.getByTestId("position-symbol")).toHaveText("XYZ");
  const campaigns = page.getByTestId("campaign");
  const before = await campaigns.count();
  const callRow = page
    .getByTestId("campaign-orders")
    .locator("tbody tr", { hasText: "24.2.'25" })
    .first();
  await expect(callRow).toContainText("$91,72");
  await shot(page, "position-detail");
  await callRow.getByTestId("order-menu").click();
  await page.getByTestId("campaign-start").click();
  await expect(campaigns).toHaveCount(before + 1);
  await expect(page.getByText("neu begonnen")).toBeVisible();
  // Effektiver Einstand beginnt neu: (9.500 − 118,95) / 100
  await expect(
    page.getByTestId("campaign-orders").locator("tbody tr", { hasText: "24.2.'25" }).first(),
  ).toContainText("$93,81");
  await shot(page, "position-detail-geteilt");
  await page
    .getByTestId("campaign-orders")
    .locator("tbody tr", { hasText: "24.2.'25" })
    .first()
    .getByTestId("order-menu")
    .click();
  await page.getByTestId("campaign-join").click();
  await expect(campaigns).toHaveCount(before);
  await page.goto("/positionen");

  // Filter nach Risikoklasse
  await page.getByLabel("Filter Risikoklasse").selectOption("Index");
  await expect(page).toHaveURL(/risiko=Index/);
  await expect(open).toContainText("RUT");
  await page.getByLabel("Filter Risikoklasse").selectOption("-");
  await expect(page).toHaveURL(/risiko=-/);
  await expect(open).not.toContainText("RUT");
  const posCsv = await page.request.get("/api/export/positionen?risiko=Index");
  expect(posCsv.ok()).toBe(true);
  const posText = await posCsv.text();
  expect(posText).toContain("Symbol;Depot;Aktien");
  expect(posText).toMatch(/RUT;.*;Index;Index/);

  // Depotübersicht: Risiko- und Branchenverteilung
  await page.goto("/");
  await expect(page.getByTestId("risk-distribution")).toContainText("Index");
  await expect(page.getByTestId("sector-distribution")).toContainText("Index");
  await shot(page, "depot-verteilung");
  await page.goto("/positionen");

  await page.getByRole("link", { name: "Abgeschlossene Positionen" }).click();
  await expect(page.getByTestId("closed-positions")).toBeVisible();
  // Eine Zeile je Basiswert, alle Runden zusammengefasst
  const closedSymbols = await page
    .getByTestId("closed-positions")
    .locator("tbody tr td:nth-child(2) a")
    .allTextContents();
  expect(closedSymbols.length).toBeGreaterThan(0);
  expect(new Set(closedSymbols).size).toBe(closedSymbols.length);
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

  // Journal: Stimmung und Kommentar je Trade
  const firstRow = trades.locator("tbody tr").first();
  await firstRow.getByTestId("mood-button").click();
  await expect(page.getByRole("listbox", { name: "Stimmung wählen" })).toBeVisible();
  // Ohne fullPage: die Größenänderung schließt das Aufklappmenü.
  await shot(page, "stimmung-auswahl", false);
  await page.getByRole("option", { name: "8", exact: true }).click();
  await expect(firstRow.getByTestId("mood-button")).toContainText("8");
  await firstRow.getByTestId("comment-button").click();
  await page.getByLabel("Kommentar", { exact: true }).fill("Prämie früh mitgenommen");
  await page.getByLabel("Kommentar", { exact: true }).press("Enter");
  await expect(firstRow.getByTestId("comment-button")).toHaveText("Prämie früh mitgenommen");
  await page.reload();
  await expect(trades.locator("tbody tr").first().getByTestId("mood-button")).toContainText("8");
  await expect(trades.locator("tbody tr").first()).toContainText("Prämie früh mitgenommen");
  await expect(trades.locator("tfoot")).toContainText("Ø 8,0");
  await shot(page, "trades-journal");

  await page.getByLabel("Filter Stimmung").selectOption("8-10");
  await expect(page).toHaveURL(/stimmung=8-10/);
  await expect(trades.locator("tbody tr")).toHaveCount(1);
  const tradesCsv = await page.request.get("/api/export/trades?stimmung=8-10");
  const tradesText = await tradesCsv.text();
  expect(tradesCsv.headers()["content-type"]).toContain("text/csv");
  expect(tradesText).toContain(";8;Prämie früh mitgenommen");
  expect(tradesText.trim().split("\r\n")).toHaveLength(2);
  await page.goto("/trades");
  await page.getByLabel("Suche").fill("RUT");
  await page.getByLabel("Suche").press("Enter");
  await expect(page).toHaveURL(/q=RUT/);
  await expect(trades).not.toContainText("ABC:");

  // Dividenden als Zeilen der Trade-Liste (netto, Quellensteuer unter Gebühren)
  await page.goto("/trades?art=dividenden");
  await expect(trades.locator("tbody tr").first()).toContainText("Dividende");
  await expect(trades).not.toContainText("Verfallen");
  await shot(page, "trades-dividenden");
  await page.goto("/trades?art=trades");
  await expect(trades).not.toContainText("Dividende");

  // Bar
  await page.getByRole("link", { name: "Bar", exact: true }).click();
  await expect(page.getByTestId("cash-table")).toBeVisible();
  await shot(page, "bar");

  // Import-Statistik je Lauf unter Verbindungen
  await page.goto("/verbindungen");
  await page.getByText("Letzte Abrufe").first().click();
  const runs = page.getByTestId("import-runs").first();
  await expect(runs).toContainText("importiert");
  await expect(runs.locator("th", { hasText: "aktualisiert" })).toBeVisible();
  await shot(page, "verbindungen-abrufe");

  // Lot-Methode je Depot: LOFO verkauft das günstigere LOT-Paket zuerst
  const lotSelect = page.getByLabel("Lot-Methode für Trading-Lots");
  await expect(lotSelect).toHaveValue("fifo");
  await lotSelect.selectOption("lofo");
  await expect(lotSelect).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel("Lot-Methode für Trading-Lots")).toHaveValue("lofo");
  await page.getByLabel("Depot", { exact: true }).selectOption({ label: "Trading-Lots" });
  await page.goto("/positionen");
  const lotRow = page.getByTestId("open-positions").locator("tr", { hasText: "LOT" }).first();
  // Offen bleibt das Paket zu 50 $ (5.001 $ Einstand) statt 40 $
  await expect(lotRow).toContainText("5.001,00");
  await page.goto("/trades");
  await expect(page.getByTestId("order-table")).toContainText("Realisiert (LOFO)");
  await expect(page.getByTestId("order-table")).toContainText("1.998,00");

  await checkStrategies(page);

  // Handelsbestätigungen des laufenden Tages erscheinen als vorläufige Trades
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
      resolve(root, "fixtures/flex/synthetic/trade-confirms.xml"),
    ],
    { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "inherit" },
  );
  await page.reload();
  const provisional = page.getByTestId("provisional");
  await expect(provisional).toHaveCount(2);
  await expect(
    page.getByTestId("order-table").locator("tr", { has: provisional }).first(),
  ).toContainText("LOT");
  await shot(page, "trades-vorlaeufig");
  await page.getByLabel("Depot", { exact: true }).selectOption({ label: "Alle Depots" });

  // Menü Ansicht: Beträge verstecken, bleibt nach dem Neuladen
  await page.goto("/");
  const menu = page.getByTestId("view-menu");
  await menu.getByText("Ansicht").click();
  await menu.getByLabel("Beträge verstecken").check();
  await expect(page.locator("html")).toHaveAttribute("data-hide-amounts", "");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-hide-amounts", "");
  await expect(page.locator(".amount").first()).toBeHidden();
  await shot(page, "betraege-versteckt");
  await page.goto("/positionen");
  await shot(page, "betraege-versteckt-positionen");
  await page.goto("/");
  await page.getByTestId("view-menu").getByText("Ansicht").click();
  await page.getByTestId("view-menu").getByLabel("Beträge verstecken").uncheck();
  await expect(page.locator("html")).not.toHaveAttribute("data-hide-amounts", "");

  // Thema Automatisch folgt dem Betriebssystem
  await page.getByTestId("view-menu").getByLabel("Automatisch").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "auto");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(247, 247, 248)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("body")).not.toHaveCSS("background-color", "rgb(247, 247, 248)");

  // Helles Thema: bleibt nach dem Neuladen
  await page.getByTestId("view-menu").getByLabel("Hell", { exact: true }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await shot(page, "hell-depot");
  await page.goto("/positionen");
  await shot(page, "hell-positionen");
  await page.goto("/trades");
  await shot(page, "hell-trades");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "Hauptnavigation" })).toBeHidden();
  await page.goto("/rendite");
  await shot(page, "druck-rendite");
  await page.emulateMedia({ media: "screen" });
  await page.getByTestId("view-menu").getByText("Ansicht").click();
  await page.getByTestId("view-menu").getByLabel("Dunkel").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await checkMobile(page);
});

/** Strategien: anlegen, dokumentieren, Basiswerten zuordnen, filtern und löschen. */
async function checkStrategies(page: Page) {
  await page.getByLabel("Depot", { exact: true }).selectOption({ label: "Alle Depots" });
  await expect(page.getByLabel("Depot", { exact: true })).toHaveValue("all");
  await page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .getByRole("link", { name: "Strategien" })
    .click();
  await page.getByLabel("Name").fill("Beispiel-Grid");
  await page.getByLabel("Kurzbeschreibung (optional)").fill("Short Puts auf festen Stufen");
  await page.getByLabel("Link zum Dokument (optional)").fill("http://example.com");
  await page.getByLabel("Markdown-Datei").setInputFiles({
    name: "grid.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "## Regeln\n\n1. Put verkaufen\n2. Absichern\n\n| Stufe | Kurs |\n| --- | --- |\n| 1 | 95 |\n\n<script>alert(1)</script>\n",
    ),
  });
  await expect(page.getByLabel("Dokumentation (Markdown)")).toHaveValue(/Put verkaufen/);
  await page.getByRole("button", { name: "Strategie anlegen" }).click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Beispiel-Grid");
  await page.getByLabel("Link zum Dokument (optional)").fill("https://example.com/grid");
  await page.getByRole("button", { name: "Strategie anlegen" }).click();
  await expect(page).toHaveURL(/\/strategien\/[0-9a-f-]{36}$/);
  const url = page.url();
  const doc = page.getByTestId("strategy-documentation");
  await expect(doc.getByRole("heading", { name: "Regeln" })).toBeVisible();
  await expect(doc.locator("table")).toContainText("95");
  await expect(doc.locator("script")).toHaveCount(0);

  // Zuordnen auf der Strategieseite (abgeschlossener Basiswert) und bei den Positionen
  const assign = page.getByLabel("Basiswert zuordnen");
  const xyz = await assign.locator("option", { hasText: "XYZ" }).first().getAttribute("value");
  await assign.selectOption(xyz);
  await page.getByRole("button", { name: "Zuordnen" }).click();
  const assigned = page.getByTestId("strategy-positions");
  await expect(assigned.getByRole("link", { name: "XYZ" })).toBeVisible();

  await page.goto("/positionen");
  const open = page.getByTestId("open-positions");
  const rut = open.locator("tr", { hasText: "RUT" }).first();
  await rut.getByTestId("strategy-picker").selectOption({ label: "Beispiel-Grid" });
  await expect(rut.getByTestId("strategy-picker")).toBeEnabled();
  await page.getByLabel("Filter Strategie").selectOption({ label: "Beispiel-Grid" });
  await expect(page).toHaveURL(/strategie=[0-9a-f-]{36}/);
  await expect(open.locator("tbody tr")).toHaveCount(1);
  await expect(open).toContainText("RUT");
  const csv = await page.request.get(`/api/export/positionen${new URL(page.url()).search}`);
  expect(await csv.text()).toMatch(/RUT;.*;Beispiel-Grid/);

  await page.goto(url);
  await expect(assigned.locator("tbody tr")).toHaveCount(2);
  // Grid-Plan: Eingabefehler, Level, Abweichungen und Monatsübersicht
  const grid = page.getByTestId("grid-XYZ");
  await grid.getByText("Plan anlegen").click();
  await grid.getByLabel("Gilt ab").fill("2025-01-01");
  await grid.getByLabel("Startpreis (Level 0)").fill("abc");
  await grid.getByLabel("Level unter dem Start").fill("4");
  await grid.getByRole("button", { name: "Plan speichern" }).click();
  await expect(grid.getByTestId("form-error")).toContainText("Startpreis");
  await grid.getByLabel("Startpreis (Level 0)").fill("100,00");
  await grid.getByRole("button", { name: "Plan speichern" }).click();
  await expect(grid.getByTestId("grid-table").locator("tbody tr")).toHaveCount(5);
  await expect(grid.getByTestId("grid-table")).toContainText("90,25");
  await expect(grid.getByTestId("grid-history")).toContainText("Level übersprungen");
  await expect(page.getByTestId("strategy-months")).toContainText("Gesamt");
  await shot(page, "strategie-detail");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await shot(page, "mobil-strategie-detail");
  await page.setViewportSize({ width: 1280, height: 720 });
  await grid.getByRole("button", { name: "entfernen" }).click();
  await expect(grid.getByTestId("grid-table")).toHaveCount(0);
  // "gilt ab" in der Zukunft: Kampagnen davor zählen nicht mehr
  const since = page.getByLabel("XYZ gilt ab");
  await since.fill("2099-01-01");
  await since.blur();
  await expect(assigned.locator("tr", { hasText: "XYZ" })).toContainText("0 / 0");
  await page.reload();
  await expect(page.getByLabel("XYZ gilt ab")).toHaveValue("2099-01-01");
  await page.goto("/strategien");
  await expect(page.getByTestId("strategies")).toContainText("Beispiel-Grid");
  await shot(page, "strategien");

  await page.goto(url);
  await page.getByText("Strategie löschen", { exact: true }).click();
  await page.getByLabel("Ja, diese Strategie löschen").check();
  await page.getByRole("button", { name: "Löschen" }).click();
  await expect(page).toHaveURL(/\/strategien$/);
  await expect(page.getByTestId("strategies")).toHaveCount(0);
  await page.getByLabel("Depot", { exact: true }).selectOption({ label: "Trading-Lots" });
  await page.goto("/trades");
}

/** Mobilansicht mit den importierten Daten: Navigation unten, nichts breiter als der Bildschirm. */
async function checkMobile(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const mobileNav = page.getByRole("navigation", { name: "Navigation (mobil)" });
  await expect(mobileNav).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Hauptnavigation" })).toBeHidden();
  for (const [label, url, name] of [
    ["Positionen", /\/positionen$/, "mobil-positionen"],
    ["Trades", /\/trades$/, "mobil-trades"],
    ["Bar", /\/bar$/, "mobil-bar"],
    ["Strategien", /\/strategien$/, "mobil-strategien"],
    ["IBKR", /\/verbindungen$/, "mobil-verbindungen"],
    ["Depot", /\/$/, "mobil-depot"],
  ] as const) {
    await mobileNav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(url);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `${label} ist breiter als der Bildschirm`).toBeLessThanOrEqual(0);
    await shot(page, name, false);
  }
  await page.goto("/rendite");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}
