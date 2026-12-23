# Visual Trading Journal

Web-App, die mehrere Interactive-Brokers-Depots (Einzelkonten und Master-Konten mit
Unterkonten) über den Flex Web Service täglich importiert und daraus Positionen, Trades,
Optionen-Cashflows, FIFO-Ergebnisse und die Depotentwicklung in EUR oder USD berechnet.
Gehostet auf Azure (Germany West Central), nur für den Eigentümer, Login mit Pflicht-2FA.
Projektplan: https://claude.ai/artifact/4Cy7Ku16rYD7qpYZ2V9WKq

## Aufbau

- `apps/web`: Next.js 16 (App Router), Oberfläche und API, Better Auth (Passwort + TOTP).
  Seiten holen ihre Daten über `getPortfolio()` (`apps/web/src/lib/portfolio.ts`): Fakten der
  gewählten Depots → `analyze()`, je Prozess zwischengespeichert bis zum nächsten Import.
  Depotwahl im Cookie, Anzeigewährung je Depot in `broker_account.display_currency`.
  Journal (Stimmung, Kommentar, Risikoklasse, Branche) in `position_note`/`trade_note`
  (`packages/db/src/schema/journal.ts`), geladen je Anfrage über `loadJournal()`, gespeichert per
  Server Action (`app/(app)/journal-actions.ts`); Filter und CSV-Export (`/api/export/<bereich>`)
  teilen sich die Zeilenauswahl in `lib/journal-views.ts` und die Sortierung (`?sort=`) in
  `lib/sorting.ts`. Detailseite je Basiswert `/positionen/<underlyingKey>` mit laufenden Summen
  (`campaignSteps()`); "Hier neue Position beginnen" speichert `campaign_start` (tradeID), der
  Rechenkern liest es als `CoreInput.campaignStarts`. Strategien (`/strategien`, Tabellen
  `strategy` und `strategy_assignment` in `schema/strategy.ts`, Auswertung in `lib/strategies.ts`):
  Dokumentation als Markdown in der Datenbank, Zuordnung je Depot und Basiswert. Grid-Pläne mit
  Historie in `strategy_grid`, Level aus `gridPlan()` (`packages/core/src/grid.ts`), Regelprüfung
  und heutiger Stand in `lib/grid-check.ts` (nur Anzeige)
- `apps/worker`: pg-boss-Worker; Befehle `migrate`, `run-once` (Container Apps Job), `serve`,
  `recompute`, `backup`, `restore-test`, `restore <sicherung|latest> --yes`,
  `import-file <email> <datei.xml …>` (lokale Daten/E2E); rechnet nach jedem vollständigen Import Lots, Schließungen, Kampagnen und den
  Abgleich mit IBKR neu (`apps/worker/src/core/recompute.ts`, Tabellen in `schema/derived.ts`)
- `packages/core`: reine Rechenlogik ohne Datenbank und Netzwerk: Geld, Wechselkurse,
  FIFO/Lots, Trade-Liste je Order, Kampagnen, Optionsstatistik, Kapitalbindung, TWR,
  Rendite & Cashflow, Abgleich mit IBKR. Einstieg `analyze()`; Eingabe ist `CoreInput`,
  den `toCoreInput()` in `@vtj/flex` aus geparsten Flex-Dateien baut
- `packages/flex`: Flex Web Service v3 (Client, Drosselung, Fehlercodes), XML-Parser,
  Token-Verschlüsselung, Anonymisierung; Job-Vertrag `flex-sync` zwischen Web und Worker
- `fixtures/flex`: Flex-XML für Tests (synthetisch oder anonymisiert, nie echt)
- `packages/db`: Drizzle-Schema, SQL-Migrationen in `packages/db/drizzle`
- `packages/analysis`: lädt Faktentabellen als `CoreInput` (`loadCoreInput`, `analyzeAccounts`);
  gemeinsam für Worker und Web-App
- `infra`: Bicep für Azure, `bootstrap.sh` für die einmalige Einrichtung; Sicherungen,
  Alarme und Kosten in `docs/betrieb.md`

## Betrieb

- Der Worker meldet Betriebsereignisse als JSON-Zeile mit `"vtj":"ops"` (`emitOps()` in
  `apps/worker/src/ops/events.ts`); die Alarmregeln in `infra/modules/monitoring.bicep`
  fragen die Ereignisnamen ab. Namen nur zusammen mit den Abfragen ändern.
- Keine Tokens, Kontonummern oder Beträge in Logs oder Betriebsereignisse.
- Sicherungstests brauchen `pg_dump`/`pg_restore`/`psql` in der Version des Servers (17),
  sonst werden sie übersprungen.

Workspace-Pakete werden nicht gebaut, sondern als TypeScript-Quellen importiert
(Imports mit `.ts`-Endung). Next.js transpiliert sie, der Worker bündelt sie mit esbuild.

## Befehle

- `pnpm db:up` Postgres lokal per Docker Compose
- `pnpm db:migrate` Migrationen anwenden
- `pnpm db:generate` neue Migration aus dem Schema erzeugen (nie Migrationen von Hand ändern)
- `pnpm dev` Web-App und Worker
- `pnpm test` alle Tests (Datenbanktests brauchen `DATABASE_URL`)
- `pnpm test:core` nur Rechenkern
- `pnpm --filter @vtj/web test:e2e` Playwright (vorher `pnpm build`); `SCREENSHOT_DIR=…`
  legt Bildschirmfotos der Bereiche ab
- `pnpm --filter @vtj/worker exec tsx src/index.ts import-file du@example.com fixtures/flex/synthetic/*.xml`
  synthetische Daten für einen lokalen Nutzer laden
- `pnpm lint` / `pnpm lint:fix` Biome
- `pnpm typecheck`
- `pnpm --filter @vtj/flex anonymize --out fixtures/flex/anonymized <datei.xml …>` echte
  Flex-Dateien für Fixtures anonymisieren

## Regeln für Geld

- Beträge nie als `number`, immer `Decimal` mit Währung (`money()` aus `@vtj/core`).
- In der Datenbank `numeric`, nie `real`/`double`.
- Gerundet wird nur in der Anzeige. Zahlen im deutschen Format.
- Vergangene Werte mit dem Kurs ihres Tages umrechnen, aktuelle mit dem Kurs des letzten Imports.

## Regeln für Daten

- Rohdaten (Flex-XML) nie ändern; Upserts nur über IBKR-IDs (tradeID, transactionID, conid).
- Abgeleitete Tabellen (Lots, FIFO, Kampagnen) nur über den Rechenkern füllen; sie dürfen
  jederzeit gelöscht und neu berechnet werden.
- Nutzereingaben (Tags, Kommentare) hängen an stabilen IBKR-Schlüsseln, nicht an internen IDs.
- Eine Flex-Verbindung liefert ein oder mehrere Depots; IBKR-Limits gelten je Token, deshalb
  drosselt der Worker je Verbindung (Tabelle `flex_request`, 1 Anfrage/1,2 s, 10 je 61 s).
- Die Web-App spricht nie mit IBKR; sie legt nur pg-boss-Jobs an (`enqueueFlexSync`).
- Handelsbestätigungen (Flex-Query-Typ TCF, `queryIds.tradeConfirm`, optional) holt der Worker
  werktags 15:30–23:00 Uhr alle 30 Minuten (Job-Modus `confirms`) in `trade_confirm`. Sie zählen
  als vorläufige Ausführungen (`Execution.provisional`), nur nach dem letzten Stichtag der
  Tagesabrechnung (`settledUntil()`) und ohne den Abgleich mit IBKR; Abgedecktes wird gelöscht.
- Indexstände (RUT, SPX) fehlen im Flex-Bericht: Der Worker holt IWM/SPY von Twelve Data
  (`apps/worker/src/quotes`, Tabelle `market_quote`, nur mit `TWELVE_DATA_API_KEY`), die Web-App
  nähert mit festem Faktor (`packages/core/src/index-proxy.ts`) und zeigt „≈“. Nur Anzeige, nie
  Eingabe des Rechenkerns.
- Faktentabellen haben `ibkr_key` (IBKR-ID oder Hash über alle Attribute) und `raw` mit allen
  Flex-Attributen; Upsert immer über (Depot, ibkr_key).

## Fachbegriffe

- Stimmung: 1–10 je Trade bzw. Bar-Buchung, jede Stufe mit eigenem Smiley, Standard "k.A.".
- Strategie: Handelsregelwerk des Nutzers, in jedem Depot anwendbar; je Depot und Basiswert
  höchstens eine. `since` begrenzt auf Kampagnen, die ab diesem Tag begannen. Regelwerke sind
  Nutzerdaten und gehören nicht ins Repo.
- Cashflowrendite einer Strategie = Netto-Prämien des laufenden Jahres (inkl. gekaufter
  Absicherungen) / Einstand der offenen Aktien.
- Grid-Plan: Einstiegsstufen je Strategie, Depot und Basiswert ab einem Tag; jedes Level liegt den
  Abstand unter dem vorherigen Level. Neustart = neuer Plan, Trades zählen gegen den damals gültigen.
- Risikoklasse und Branche: je Basiswert (conid), depotübergreifend; Freitext mit Vorschlägen.
- Kampagne: alle Trades eines Basiswerts von der Eröffnung bis Aktien und Optionen auf null stehen.
- Lot: offene oder geschlossene Position mit Einstand. Lot-Methode je Depot
  (`broker_account.lot_method`): FIFO (Standard, steuerlich) oder LOFO (Lowest-In, First-Out,
  niedrigster Einstand je Stück zuerst). `analysis.fifo` folgt der Methode; der Abgleich mit
  IBKR rechnet immer FIFO.
- Zuteilung: Short-Option wird ausgeübt, Aktien-Lot zum Strike entsteht.
- Cashflow pro Aktie = Netto-Prämie nach Gebühren / (Kontrakte × Multiplikator).
- Rendite Teilkapital = Cashflow pro Aktie / Strike.
- Effektiver Einstand = (Einstand der Aktien − Summe Netto-Prämien der Kampagne) / Aktienanzahl
  (je Kampagne, Detailseite). Offene Positionen rechnen über die Historie des Basiswerts im Depot
  (`Campaign.history`: alle Runden seit dem letzten "Hier neue Position beginnen"):
  Effektiver Einstiegspreis = −Σ Cashflow / Aktien, ohne Aktien Break-even bei Zuteilung der
  Short Puts = Strike − Σ Cashflow je Einheit.
- Ø Kaufwert (offene Positionen) = Einstand der offenen Aktien − realisierte Aktienergebnisse
  aller Runden der Historie (`CampaignHistory.stockNetCost`), unabhängig von FIFO/LOFO.
- Kapitalbedarf: Spreads binden nur die Spreadbreite, Strangles nur die größere Seite.
- Zuteilung in der Trade-Liste wie IBKR und Referenz (`runFifo(…, { premiumIntoStock: true })`
  nur für `analysis.orders`): Prämie der Option wandert in Einstand bzw. Erlös der Aktie,
  Optionszeile realisiert 0. Lots, Kampagnen und Positionen rechnen mit Einstand zum Strike.

## Tests

- Jede Änderung am Rechenkern braucht einen Fixture-Test; neue Flex-Fälle zuerst als Fixture.
- Datenbanktests laufen in einer Transaktion mit Rollback.

## Sicherheit

- Keine Tokens, Kontonummern oder echten XML-Dateien ins Repo (das Repo ist öffentlich).
  Fixtures nur über das Anonymisierungsskript (ab M1).
- Flex-Tokens AES-256-GCM-verschlüsselt, Schlüssel aus Key Vault (`TOKEN_ENCRYPTION_KEY`).
- 2FA ist Pflicht: geschützte Seiten nutzen `requireUser()` aus `apps/web/src/lib/session.ts`.
- Registrierung nur für `ALLOWED_SIGNUP_EMAILS`.
- Keine externen Skripte, Fonts oder CDNs (CSP in `apps/web/src/proxy.ts`).

## UI

- Dark Theme, Layout nach der UI-Referenz (linke Navigation Depot, Positionen, Trades, Bar;
  Kopfzeile mit Depot- und Währungsumschalter, letztes Update, KPI-Leiste).
- Menü "Ansicht" in der Kopfzeile (`components/view-menu.tsx`): Thema Dunkel/Hell/Automatisch
  und "Beträge verstecken" (Cookies, `getViewPrefs()`); Geldbeträge tragen die Klasse `amount`,
  damit das Verstecken greift (`<Amount>` macht das selbst).
- Schmale Bildschirme (< md): linke Navigation weg, `MobileNav` am unteren Rand; Tabellen
  scrollen in `overflow-x-auto`, keine Seite darf breiter als der Bildschirm sein (E2E prüft das).
- Trade-Liste enthält Dividenden und Kommissionsanpassungen (`lib/dividends.ts`, `TradeItem`),
  Journal über die Bar-Buchung.
- Zeitpunkte von IBKR (New Yorker Zeit) werden in der Anzeige in deutsche Zeit umgerechnet
  (`toDisplayTime()`/`displayDate()` in `lib/format.ts`); gespeichert bleibt die IBKR-Zeit.
- Deutsche Texte.
