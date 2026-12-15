/**
 * Anonymisiert echte Flex-XML-Dateien für Fixtures.
 *
 *   pnpm --filter @vtj/flex anonymize --out fixtures/flex <datei.xml> [weitere.xml …]
 *
 * Alle Dateien eines Aufrufs teilen sich dieselbe Zuordnung (z. B. bleibt ein
 * Konto in allen Jahresdateien dasselbe Platzhalterkonto). Die Zuordnung wird
 * nicht gespeichert. Das Ergebnis vor dem Commit trotzdem kurz durchsehen.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { FlexAnonymizer } from "../src/anonymize.ts";
import { parseFlexXml } from "../src/parser.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string", short: "o" } },
});

if (!values.out || positionals.length === 0) {
  console.error("Aufruf: anonymize --out <Zielordner> <datei.xml> [weitere.xml …]");
  process.exit(2);
}

/** pnpm --filter wechselt ins Paketverzeichnis; INIT_CWD ist der Ordner des Aufrufs. */
const baseDir = process.env.INIT_CWD ?? process.cwd();
const outDir = resolve(baseDir, values.out);
mkdirSync(outDir, { recursive: true });
const anonymizer = new FlexAnonymizer();

for (const file of positionals) {
  const input = readFileSync(resolve(baseDir, file), "utf8");
  const output = anonymizer.anonymize(input);
  const report = parseFlexXml(output);
  const target = join(outDir, basename(file).replace(/\.xml$/i, ".anon.xml"));
  writeFileSync(target, output);
  const rows = report.statements.reduce(
    (n, s) => n + s.trades.length + s.cashTransactions.length,
    0,
  );
  console.log(`${target}: ${report.statements.length} Konten, ${rows} Trades und Buchungen`);
}

const s = anonymizer.stats();
console.log(`Ersetzt: ${s.accounts} Kontonummern, ${s.ids} IBKR-IDs`);
