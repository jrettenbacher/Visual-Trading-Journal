import { Decimal, GRID_MAX_LEVELS } from "@vtj/core";
import { parseSince } from "./strategy-input";

/** Eingabe eines Grid-Plans; nur auf dem Server. */
export interface GridValues {
  startedOn: string;
  /** Dezimalzahlen als Text für die Datenbank. */
  initial: string;
  step: string;
  levels: number;
  contractsPerLevel: number;
  note: string | null;
}

/** Deutsche oder englische Dezimalzahl ("239,50", "1.239,50", "239.5"); null, wenn ungültig. */
export function parseDecimal(value: unknown): Decimal | null {
  if (typeof value !== "string") return null;
  let v = value.trim();
  if (v.includes(",")) {
    if (!/^(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(v)) return null;
    v = v.replaceAll(".", "").replace(",", ".");
  }
  return /^\d{1,9}(\.\d{1,6})?$/.test(v) ? new Decimal(v) : null;
}

/** Prüft den Grid-Plan; der Abstand kommt in Prozent. Bei einem Fehler dessen Text. */
export function parseGridInput(form: Pick<FormData, "get">): GridValues | string {
  const startedOn = parseSince(form.get("startedOn"));
  const initial = parseDecimal(form.get("initial"));
  const step = parseDecimal(form.get("step"));
  const levels = Number(form.get("levels"));
  const contractsPerLevel = Number(form.get("contracts"));
  const note = String(form.get("note") ?? "").trim();
  if (!startedOn) return "Bitte angeben, ab wann der Plan gilt.";
  if (!initial?.gt(0)) return "Bitte einen Startpreis größer 0 angeben.";
  if (!step?.gt(0) || !step.lt(100)) return "Der Abstand muss zwischen 0 und 100 % liegen.";
  if (!Number.isInteger(levels) || levels < 1 || levels > GRID_MAX_LEVELS) {
    return `1 bis ${GRID_MAX_LEVELS} Level sind möglich.`;
  }
  if (!Number.isInteger(contractsPerLevel) || contractsPerLevel < 1 || contractsPerLevel > 100) {
    return "1 bis 100 Kontrakte je Level sind möglich.";
  }
  if (note.length > 500) return "Die Notiz darf höchstens 500 Zeichen haben.";
  return {
    startedOn,
    initial: initial.toFixed(),
    step: step.div(100).toFixed(),
    levels,
    contractsPerLevel,
    note: note || null,
  };
}
