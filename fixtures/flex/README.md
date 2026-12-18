# Flex-Fixtures

Testdaten für Parser, Import und (ab M2) den Rechenkern.

- `synthetic/`: von Hand geschriebene Dateien im Format einer Activity Flex Query
  (Einzelkonto und Master-Konto mit zwei Unterkonten). Sie enthalten keine echten Daten.
- `anonymized/`: echte Flex-Dateien, die vorher mit dem Anonymisierungsskript bearbeitet
  wurden. Nur so dürfen echte Dateien ins Repo, denn das Repo ist öffentlich:

  ```sh
  pnpm --filter @vtj/flex anonymize --out fixtures/flex/anonymized ~/Downloads/einzelkonto-2025.xml
  ```

  Das Skript ersetzt Kontonummern, Namen, Adressen, E-Mail und alle IBKR-IDs und bricht ab,
  wenn danach noch eine ursprüngliche Kontonummer im Text steht. Beträge, Kurse und Symbole
  bleiben erhalten. Die Datei vor dem Commit trotzdem kurz durchsehen.
