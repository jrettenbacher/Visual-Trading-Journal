/**
 * Journal: Stimmung, Kommentar, Risikoklasse und Branche. Reine Funktionen ohne
 * Datenbank, damit Server, Client-Komponenten und Tests sie teilen können.
 */

export type NoteKind = "order" | "cash";

/** Stimmung 1–10, jede Stufe mit eigenem Smiley wie in der Vorlage. */
export const MOODS: readonly { value: number; emoji: string; label: string }[] = [
  { value: 10, emoji: "🤩", label: "begeistert" },
  { value: 9, emoji: "😁", label: "sehr gut" },
  { value: 8, emoji: "🤪", label: "übermütig" },
  { value: 7, emoji: "😊", label: "gut" },
  { value: 6, emoji: "🙂", label: "zufrieden" },
  { value: 5, emoji: "😐", label: "neutral" },
  { value: 4, emoji: "🙁", label: "unzufrieden" },
  { value: 3, emoji: "🥺", label: "besorgt" },
  { value: 2, emoji: "😔", label: "schlecht" },
  { value: 1, emoji: "😬", label: "sehr schlecht" },
];

export const NO_MOOD_LABEL = "k.A.";
/** Platzhalter für "nicht zugeordnet" in Filtern und Verteilungen. */
export const UNASSIGNED = "-";
export const UNASSIGNED_LABEL = "nicht zugeordnet";

export function moodOf(value: number | null | undefined) {
  return value == null ? undefined : MOODS.find((m) => m.value === value);
}

/** Vorschläge für die Risikoklasse; eigene Werte sind erlaubt. */
export const RISK_CLASS_SUGGESTIONS = ["A", "B", "C", "D", "Index"];

/** Sektoren nach GICS auf Deutsch, dazu "Index"; eigene Werte sind erlaubt. */
export const SECTOR_SUGGESTIONS = [
  "Basiskonsumgüter",
  "Energie",
  "Finanzwesen",
  "Gesundheitswesen",
  "Immobilien",
  "Industrie",
  "Informationstechnologie",
  "Kommunikationsdienste",
  "Nicht-Basiskonsumgüter",
  "Roh-, Hilfs- und Betriebsstoffe",
  "Versorger",
  "Index",
];

export const LIMITS = { riskClass: 40, sector: 80, comment: 2000, key: 300 } as const;

/** Freitext normalisieren: Leerraum zusammenfassen, leer = null. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  if (!v) return null;
  return v.slice(0, max);
}

/** Kommentar: Zeilenumbrüche bleiben, Leerraum am Rand fällt weg. */
export function cleanComment(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\r\n?/g, "\n").trim();
  if (!v) return null;
  return v.slice(0, LIMITS.comment);
}

/** Stimmung aus Formular oder Aufruf: 1–10, alles andere = k.A. (null). */
export function parseMood(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
}

/** Schlüssel der Bar-Buchung für das Journal. */
export function cashRefKey(accountId: string, key: string): string {
  return `${accountId}|${key}`;
}

/**
 * Schlüssel eines Trades (Order) für das Journal: der Order-Schlüssel aus der
 * Trade-Liste (`Konto|orderID|conid`); Einzelbuchungen ohne orderID bekommen
 * das Konto vorangestellt (`Konto|tradeID`).
 */
export function orderRefKey(o: { accountId: string; key: string }): string {
  return o.key.startsWith(`${o.accountId}|`) ? o.key : `${o.accountId}|${o.key}`;
}

/** IBKR-Konto am Anfang eines Journal-Schlüssels (`Konto|…`). */
export function accountOfRefKey(refKey: string): string | null {
  const i = refKey.indexOf("|");
  return i > 0 ? refKey.slice(0, i) : null;
}

// ---- Filter ----

/** Wert eines Auswahlfilters: leer = alle, "-" = nicht zugeordnet, sonst genau dieser Wert. */
export function matchesChoice(filter: string, value: string | null | undefined): boolean {
  if (!filter) return true;
  if (filter === UNASSIGNED) return !value;
  return (value ?? "").toLowerCase() === filter.toLowerCase();
}

/** Stimmungsfilter: "" alle, "ka" ohne Stimmung, "1"…"10" genau, "1-4"/"5-7"/"8-10" Bereich. */
export const MOOD_FILTERS: readonly { value: string; label: string }[] = [
  { value: "", label: "alle Stimmungen" },
  { value: "8-10", label: "8–10 gut" },
  { value: "5-7", label: "5–7 mittel" },
  { value: "1-4", label: "1–4 schlecht" },
  { value: "ka", label: "k.A." },
  ...MOODS.map((m) => ({ value: String(m.value), label: `${m.emoji} ${m.value}` })),
];

export function matchesMood(filter: string, mood: number | null | undefined): boolean {
  if (!filter) return true;
  if (filter === "ka") return mood == null;
  const range = /^(\d{1,2})-(\d{1,2})$/.exec(filter);
  if (range) {
    if (mood == null) return false;
    return mood >= Number(range[1]) && mood <= Number(range[2]);
  }
  const n = parseMood(filter);
  return n != null && mood === n;
}

/** Werte für ein Auswahlfeld: Vorschläge plus eigene Einträge, sortiert, ohne Dubletten. */
export function choiceOptions(suggestions: readonly string[], used: Iterable<string | null>) {
  const seen = new Map<string, string>();
  for (const v of [...suggestions, ...used]) {
    if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "de"));
}

// ---- CSV ----

/**
 * CSV für Excel mit deutscher Einstellung: Semikolon als Trenner, CRLF,
 * UTF-8 mit BOM. Felder mit Trenner, Anführungszeichen oder Umbruch werden
 * gequotet; Werte, die Excel als Formel lesen würde, bekommen ein Hochkomma.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header, ...rows].map((r) => r.map(csvField).join(";"));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export type CsvValue = string | number | null | undefined;

function csvField(v: CsvValue): string {
  if (v == null) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Dezimalzahl für CSV im deutschen Format ohne Tausenderpunkt und ohne Rundung. */
export function csvNumber(v: { toFixed(): string } | null | undefined): string {
  if (v == null) return "";
  return v.toFixed().replace(".", ",");
}
