import type { IsoDate } from "./model.ts";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function toUtc(date: IsoDate): Date {
  const m = ISO_RE.exec(date.slice(0, 10));
  if (!m) throw new Error(`Ungültiges Datum: ${date}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/** Kalendertage von `from` bis `to` (to − from). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

export type Grouping = "day" | "week" | "month" | "year";

/** ISO-Kalenderwoche als `yyyy-Www`. */
export function isoWeek(date: IsoDate): string {
  const d = toUtc(date);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Schlüssel des Zeitraums, in den ein Datum fällt. */
export function periodKey(date: IsoDate, grouping: Grouping): string {
  switch (grouping) {
    case "day":
      return date.slice(0, 10);
    case "week":
      return isoWeek(date);
    case "month":
      return date.slice(0, 7);
    case "year":
      return date.slice(0, 4);
  }
}
