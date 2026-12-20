# Flex-Fixtures

Testdaten für Parser, Import und (ab M2) den Rechenkern.

- `synthetic/`: von Hand geschriebene Dateien im Format einer Activity Flex Query. Sie
  enthalten keine echten Daten.
  - `single-account.xml`: Einzelkonto, Short Put zugeteilt, Covered Call offen.
  - `master-account.xml`: Master-Konto mit zwei Unterkonten und internem Übertrag.
  - `wheel-campaign.xml`: EUR-Konto mit USD-Werten: Short Put mit Teilausführungen
    verfällt, Wheel (Zuteilung, Covered Call zurückgekauft, Call zugeteilt), Long Call
    ausgeübt, Index-Short-Put (RUT), Devisentausch, Ein- und Auszahlung, NAV-Reihe.
    Die Rechenkern-Tests dazu stehen in `packages/flex/src/core.fixture.test.ts`.
  - `missing-expiry.xml`: Lücken in den IBKR-Daten: Optionen ohne Verfalls- bzw.
    Zuteilungsbuchung, Aktie ohne Zuteilungsbuchung, kein Abschnitt Conversion Rates.
- `anonymized/`: echte Flex-Dateien, die vorher mit dem Anonymisierungsskript bearbeitet
  wurden. Nur so dürfen echte Dateien ins Repo, denn das Repo ist öffentlich:

  ```sh
  pnpm --filter @vtj/flex anonymize --out fixtures/flex/anonymized ~/Downloads/einzelkonto-2025.xml
  ```

  Das Skript ersetzt Kontonummern, Namen, Adressen, E-Mail und alle IBKR-IDs und bricht ab,
  wenn danach noch eine ursprüngliche Kontonummer im Text steht. Beträge, Kurse und Symbole
  bleiben erhalten. Die Datei vor dem Commit trotzdem kurz durchsehen.
