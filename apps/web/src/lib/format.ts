import { Decimal } from "@vtj/core";

/**
 * Anzeigeformate im deutschen Format. Gerundet wird nur hier.
 */

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Zahl mit Tausenderpunkt und Dezimalkomma, z. B. 1.234,56. */
export function fmtNumber(value: Decimal | string, digits = 2): string {
  const d = new Decimal(value).toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);
  const [intPart = "0", frac = ""] = d.abs().toFixed(digits).split(".");
  const sign = d.isNegative() && !d.isZero() ? "-" : "";
  return `${sign}${group(intPart)}${digits > 0 ? `,${frac}` : ""}`;
}

/** Menge ohne überflüssige Nachkommastellen, z. B. 100 oder 0,5. */
export function fmtQuantity(value: Decimal | string): string {
  const d = new Decimal(value);
  const digits = d.isInteger() ? 0 : Math.min(d.decimalPlaces(), 4);
  return fmtNumber(d, digits);
}

/** Betrag mit Währung wie in der Vorlage: "-1.234,56 €", "-$1.234,56". */
export function fmtMoney(value: Decimal | string, currency: string, digits = 2): string {
  const d = new Decimal(value);
  const body = fmtNumber(d.abs(), digits);
  const rounded = d.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);
  const sign = rounded.isNegative() && !rounded.isZero() ? "-" : "";
  if (currency === "USD") return `${sign}$${body}`;
  if (currency === "EUR") return `${sign}${body} €`;
  return `${sign}${body} ${currency}`;
}

/** Anteil (0,0835) als Prozent: "8,35 %". */
export function fmtPercent(value: Decimal | string, digits = 2): string {
  return `${fmtNumber(new Decimal(value).times(100), digits)} %`;
}

export type Tone = "gain" | "loss" | "neutral";

export function toneOf(value: Decimal | null | undefined): Tone {
  if (!value || value.isZero()) return "neutral";
  return value.isNegative() ? "loss" : "gain";
}

const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONTHS = [
  "Jan.",
  "Feb.",
  "März",
  "Apr.",
  "Mai",
  "Juni",
  "Juli",
  "Aug.",
  "Sep.",
  "Okt.",
  "Nov.",
  "Dez.",
];

function parts(iso: string): { y: number; m: number; d: number } {
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
}

function utc(iso: string): number {
  const { y, m, d } = parts(iso);
  return Date.UTC(y, m - 1, d);
}

/** Datum kurz: "4.12." im laufenden Jahr, sonst "7.3.'23". */
export function fmtShortDate(iso: string, today: string): string {
  const { y, m, d } = parts(iso);
  if (iso.slice(0, 4) === today.slice(0, 4)) return `${d}.${m}.`;
  return `${d}.${m}.'${String(y).slice(2)}`;
}

/** Vollständiges Datum: 04.12.2026. */
export function fmtDate(iso: string): string {
  const { y, m, d } = parts(iso);
  return `${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}.${y}`;
}

/**
 * Datum relativ zu heute wie in der Vorlage: "heute", "gestern", Wochentag
 * innerhalb der letzten sechs Tage, sonst kurzes Datum.
 */
export function fmtRelativeDate(iso: string, today: string): string {
  const days = Math.round((utc(today) - utc(iso)) / 86_400_000);
  if (days === 0) return "heute";
  if (days === 1) return "gestern";
  if (days > 1 && days < 7) return WEEKDAYS[new Date(utc(iso)).getUTCDay()] ?? iso;
  return fmtShortDate(iso, today);
}

const IBKR_ZONE = "America/New_York";
const DISPLAY_ZONE = "Europe/Berlin";

function zoneOffsetMinutes(utcMs: number, zone: string): number {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const v = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(
    Number(v.year),
    Number(v.month) - 1,
    Number(v.day),
    Number(v.hour),
    Number(v.minute),
    Number(v.second),
  );
  return Math.round((asUtc - utcMs) / 60_000);
}

/**
 * IBKR meldet Zeitpunkte in New Yorker Zeit (ohne Zonenangabe). Für die
 * Anzeige rechnen wir sie wie die Referenz-App in deutsche Zeit um
 * (Verfall 16:20 → 22:20). Reine Tagesangaben (00:00:00) bleiben unverändert.
 */
export function toDisplayTime(dateTime: string): string {
  if (dateTime.length < 16 || dateTime.slice(11, 19) === "00:00:00") return dateTime;
  const naive = Date.UTC(
    Number(dateTime.slice(0, 4)),
    Number(dateTime.slice(5, 7)) - 1,
    Number(dateTime.slice(8, 10)),
    Number(dateTime.slice(11, 13)),
    Number(dateTime.slice(14, 16)),
    Number(dateTime.slice(17, 19) || 0),
  );
  const utcMs = naive - zoneOffsetMinutes(naive, IBKR_ZONE) * 60_000;
  const local = new Date(utcMs + zoneOffsetMinutes(utcMs, DISPLAY_ZONE) * 60_000);
  return local.toISOString().slice(0, 19);
}

/** Anzeigetag eines Zeitpunkts in deutscher Zeit (`yyyy-MM-dd`), sonst `fallback`. */
export function displayDate(dateTime: string, fallback: string): string {
  const local = toDisplayTime(dateTime);
  return local === dateTime ? fallback : local.slice(0, 10);
}

/** Uhrzeit in deutscher Zeit aus `yyyy-MM-ddTHH:mm:ss`, leer ohne Uhrzeit. */
export function fmtTime(dateTime: string): string {
  return dateTime.length >= 16 ? toDisplayTime(dateTime).slice(11, 16) : "";
}

/** Verfallstag: "14.Dez." bzw. "14.Dez.'27" außerhalb des laufenden Jahres. */
export function fmtExpiry(iso: string, today: string): string {
  const { y, m, d } = parts(iso);
  const base = `${d}.${MONTHS[m - 1] ?? m}`;
  return iso.slice(0, 4) === today.slice(0, 4) ? base : `${base}'${String(y).slice(2)}`;
}

/** Abstand in Tagen als Text: "in 4 Tagen", "heute", "vor 2 Tagen". */
export function fmtDaysUntil(iso: string, today: string): string {
  const days = Math.round((utc(iso) - utc(today)) / 86_400_000);
  if (days === 0) return "heute";
  if (days === 1) return "morgen";
  if (days > 1) return `in ${days} Tagen`;
  return days === -1 ? "gestern" : `vor ${-days} Tagen`;
}

/** Monat/Woche/Jahr-Schlüssel aus `periodKey` als Text: "Dez. 26", "KW 51 '26", "2026". */
export function fmtPeriod(key: string): string {
  const week = /^(\d{4})-W(\d{2})$/.exec(key);
  if (week) return `KW ${Number(week[2])} '${week[1]?.slice(2)}`;
  const month = /^(\d{4})-(\d{2})$/.exec(key);
  if (month) return `${MONTHS[Number(month[2]) - 1]} ${month[1]?.slice(2)}`;
  return key;
}
