/**
 * Betriebsereignisse für Monitoring und Alarme.
 *
 * Jedes Ereignis ist eine JSON-Zeile auf stdout mit dem Marker "vtj":"ops".
 * Container Apps schreibt stdout nach Log Analytics (Tabelle
 * ContainerAppConsoleLogs_CL, Spalte Log_s); die Alarmregeln in
 * infra/modules/monitoring.bicep suchen genau nach diesen Zeilen. Namen der
 * Ereignisse deshalb nicht ändern, ohne die Abfragen dort anzupassen.
 *
 * Nie Tokens, Kontonummern oder Beträge in ein Ereignis schreiben: Log
 * Analytics ist kein geschützter Speicher wie die Datenbank.
 */

export type OpsLevel = "info" | "warning" | "error";

export const OPS_EVENTS = {
  /** run-once ist vollständig durchgelaufen (Alarm, wenn er ausbleibt). */
  workerRun: "worker.run.completed",
  /** Ein Befehl des Workers ist mit Fehler beendet worden. */
  jobFailed: "job.failed",
  flexSyncSucceeded: "flex.sync.succeeded",
  /** Fehler, bei dem eine Wiederholung nichts bringt (Token, Query, Datei). */
  flexSyncFailed: "flex.sync.failed",
  /** Vorübergehender Fehler, pg-boss versucht es später erneut. */
  flexSyncRetry: "flex.sync.retry",
  /** Seit mehr als 36 Stunden kein erfolgreicher Import für eine Verbindung. */
  flexSyncStale: "flex.sync.stale",
  /** Flex-Token läuft in höchstens 14 Tagen ab oder ist abgelaufen. */
  tokenExpiring: "token.expiring",
  backupSucceeded: "backup.succeeded",
  restoreTestSucceeded: "restore_test.succeeded",
} as const;

export type OpsEvent = (typeof OPS_EVENTS)[keyof typeof OPS_EVENTS];

export interface OpsRecord {
  vtj: "ops";
  level: OpsLevel;
  event: OpsEvent;
  at: string;
  [key: string]: unknown;
}

export function opsRecord(
  event: OpsEvent,
  detail: Record<string, unknown> = {},
  level: OpsLevel = "info",
  now = new Date(),
): OpsRecord {
  return { ...detail, vtj: "ops", level, event, at: now.toISOString() };
}

/** Schreibt ein Betriebsereignis als eine JSON-Zeile. */
export function emitOps(
  event: OpsEvent,
  detail: Record<string, unknown> = {},
  level: OpsLevel = "info",
): void {
  const line = JSON.stringify(opsRecord(event, detail, level));
  if (level === "error") console.error(line);
  else console.log(line);
}

/** Fehlermeldung ohne Stacktrace, gekürzt für eine Logzeile. */
export function errorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}
