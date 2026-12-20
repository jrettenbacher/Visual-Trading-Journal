/**
 * Datumslogik für Flex-Abfragen. Daten sind Kalendertage ohne Uhrzeit und
 * werden intern als ISO-Strings `yyyy-MM-dd` geführt.
 */

export type IsoDate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COMPACT_RE = /^(\d{4})(\d{2})(\d{2})$/;

function toUtc(date: IsoDate): Date {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error(`Ungültiges Datum: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== date) throw new Error(`Ungültiges Datum: ${date}`);
  return d;
}

export function isIsoDate(value: string): boolean {
  try {
    toUtc(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Tage von `from` bis `to`, beide eingeschlossen. */
export function daysInclusive(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000) + 1;
}

/** `yyyy-MM-dd` → `yyyyMMdd` für die Parameter fd und td. */
export function toFlexDate(date: IsoDate): string {
  toUtc(date);
  return date.replaceAll("-", "");
}

/**
 * Liest ein Flex-Datum. Unterstützt `yyyyMMdd` (empfohlene Einstellung der
 * Query) und `yyyy-MM-dd`. Leere Werte ergeben null.
 */
export function parseFlexDate(value: string | undefined | null): IsoDate | null {
  if (value == null) return null;
  const v = value.trim();
  if (v === "") return null;
  const compact = COMPACT_RE.exec(v);
  const iso = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : v;
  if (!isIsoDate(iso)) throw new Error(`Unbekanntes Datumsformat in Flex: "${value}"`);
  return iso;
}

/**
 * Liest Datum und Uhrzeit aus Flex, z. B. `20251114;093512` (Trennzeichen
 * `;`, `,` oder Leerzeichen, Uhrzeit `HHmmss` oder `HH:mm:ss`). IBKR liefert
 * die Zeit ohne Zone (Zeitzone der Query-Einstellung). Wir behalten sie daher
 * als lokale Zeichenkette `yyyy-MM-ddTHH:mm:ss` ohne Umrechnung.
 */
export function parseFlexDateTime(value: string | undefined | null): string | null {
  if (value == null) return null;
  const v = value.trim();
  if (v === "") return null;
  const [datePart = "", timePart] = v.split(/[;, ]+/, 2);
  const date = parseFlexDate(datePart);
  if (!date) return null;
  if (!timePart) return `${date}T00:00:00`;
  const t = timePart.replaceAll(":", "");
  if (!/^\d{6}$/.test(t)) throw new Error(`Unbekanntes Zeitformat in Flex: "${value}"`);
  return `${date}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
}

/** Heutiges Datum in Europe/Berlin (Bezugspunkt für tägliche Importe). */
export function todayInBerlin(now = new Date()): IsoDate {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
}

export interface DateRange {
  from: IsoDate;
  to: IsoDate;
}

/** Höchstens so viele Tage deckt eine Flex-Abfrage ab. */
export const MAX_FLEX_DAYS = 365;

/**
 * Teilt den Zeitraum `from` bis `to` in Blöcke zu höchstens 365 Tagen,
 * ältester Block zuerst. Die Blockgrenzen hängen nur vom Startdatum ab, damit
 * ein abgebrochener Backfill dieselben Blöcke wiederfindet.
 */
export function planBlocks(from: IsoDate, to: IsoDate, blockDays = MAX_FLEX_DAYS): DateRange[] {
  if (blockDays < 1) throw new Error("blockDays muss mindestens 1 sein");
  if (from > to) return [];
  const blocks: DateRange[] = [];
  let start = from;
  while (start <= to) {
    const end = addDays(start, blockDays - 1);
    blocks.push({ from: start, to: end < to ? end : to });
    start = addDays(end, 1);
  }
  return blocks;
}

/** Wochentag nach UTC: 0 = Sonntag … 6 = Samstag. */
export function weekday(date: IsoDate): number {
  return toUtc(date).getUTCDay();
}

/**
 * Zeitraum, der bei IBKR tatsächlich abgefragt wird. Endet er an einem
 * Samstag, meldet der Flex Web Service 1003 („Statement is not available“),
 * auch für lange zurückliegende Zeiträume; sonntags tritt das nicht auf.
 * Samstags gibt es keine Buchungen, deshalb endet die Abfrage am Freitag.
 * Null, wenn nach dem Kürzen nichts übrig bleibt.
 */
export function statementRange(range: DateRange): DateRange | null {
  const to = weekday(range.to) === 6 ? addDays(range.to, -1) : range.to;
  return range.from <= to ? { from: range.from, to } : null;
}
