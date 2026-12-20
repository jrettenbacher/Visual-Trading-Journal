import { type Database, schema } from "@vtj/db";
import { isNotNull } from "drizzle-orm";
import { emitOps, OPS_EVENTS } from "./events.ts";

/** Ab so vielen Tagen vor Ablauf warnt der Worker (wie die Seite Verbindungen). */
export const TOKEN_WARN_DAYS = 14;
/** Ohne erfolgreichen Import seit so vielen Stunden gilt eine Verbindung als überfällig. */
export const STALE_AFTER_HOURS = 36;

const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface ConnectionState {
  id: string;
  label: string;
  tokenExpiresAt: Date | null;
  lastSyncAt: Date | null;
  createdAt: Date;
}

export interface ConnectionWarning {
  connectionId: string;
  label: string;
  kind: "token_expiring" | "stale";
  /** Tage bis zum Ablauf (negativ: abgelaufen) bzw. Stunden seit dem letzten Import. */
  value: number;
}

/**
 * Warnungen je Verbindung mit Token: Token läuft bald ab, oder seit
 * STALE_AFTER_HOURS kein erfolgreicher Import. Neue Verbindungen zählen erst
 * als überfällig, wenn sie selbst älter als diese Frist sind.
 */
export function connectionWarnings(
  connections: readonly ConnectionState[],
  now = new Date(),
): ConnectionWarning[] {
  const out: ConnectionWarning[] = [];
  for (const c of connections) {
    if (c.tokenExpiresAt) {
      const days = Math.floor((c.tokenExpiresAt.getTime() - now.getTime()) / DAY);
      if (days <= TOKEN_WARN_DAYS) {
        out.push({ connectionId: c.id, label: c.label, kind: "token_expiring", value: days });
      }
    }
    const since = c.lastSyncAt ?? c.createdAt;
    const hours = Math.floor((now.getTime() - since.getTime()) / HOUR);
    if (hours >= STALE_AFTER_HOURS) {
      out.push({ connectionId: c.id, label: c.label, kind: "stale", value: hours });
    }
  }
  return out;
}

/** Prüft alle Verbindungen mit Token und schreibt je Warnung ein Betriebsereignis. */
export async function reportConnectionWarnings(
  db: Database,
  now = new Date(),
): Promise<ConnectionWarning[]> {
  const rows = await db
    .select({
      id: schema.flexConnection.id,
      label: schema.flexConnection.label,
      tokenExpiresAt: schema.flexConnection.tokenExpiresAt,
      lastSyncAt: schema.flexConnection.lastSyncAt,
      createdAt: schema.flexConnection.createdAt,
    })
    .from(schema.flexConnection)
    .where(isNotNull(schema.flexConnection.tokenCiphertext));
  const warnings = connectionWarnings(rows, now);
  for (const w of warnings) {
    if (w.kind === "token_expiring") {
      emitOps(
        OPS_EVENTS.tokenExpiring,
        { connectionId: w.connectionId, label: w.label, daysLeft: w.value },
        "warning",
      );
    } else {
      emitOps(
        OPS_EVENTS.flexSyncStale,
        { connectionId: w.connectionId, label: w.label, hoursSinceSync: w.value },
        "warning",
      );
    }
  }
  return warnings;
}
