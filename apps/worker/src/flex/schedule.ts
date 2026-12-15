import { type Database, schema } from "@vtj/db";
import { FLEX_SYNC_QUEUE, type FlexSyncJob } from "@vtj/flex";
import { isNotNull } from "drizzle-orm";
import type { PgBoss } from "pg-boss";

/** Ab dieser Uhrzeit (Europe/Berlin) startet der tägliche Import; IBKR hat dann den Vortag verarbeitet. */
export const DAILY_IMPORT_AFTER = "07:30";

function berlinParts(now: Date): { date: string; time: string } {
  const f = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const [date = "", time = ""] = f.format(now).split(" ");
  return { date, time };
}

/**
 * Ist der tägliche Import für eine Verbindung fällig? Ja, wenn es in Berlin
 * nach 07:30 Uhr ist und heute nach 07:30 Uhr noch kein Versuch lief.
 */
export function isDailyImportDue(lastAttemptAt: Date | null, now = new Date()): boolean {
  const today = berlinParts(now);
  if (today.time < DAILY_IMPORT_AFTER) return false;
  if (!lastAttemptAt) return true;
  const last = berlinParts(lastAttemptAt);
  return last.date < today.date || (last.date === today.date && last.time < DAILY_IMPORT_AFTER);
}

/** Legt für jede fällige Verbindung einen täglichen Import an und liefert die Job-IDs. */
export async function enqueueDueDailyImports(
  db: Database,
  boss: PgBoss,
  now = new Date(),
): Promise<string[]> {
  const connections = await db
    .select({ id: schema.flexConnection.id, lastAttemptAt: schema.flexConnection.lastAttemptAt })
    .from(schema.flexConnection)
    .where(isNotNull(schema.flexConnection.tokenCiphertext));
  const ids: string[] = [];
  for (const c of connections) {
    if (!isDailyImportDue(c.lastAttemptAt, now)) continue;
    const data: FlexSyncJob = { connectionId: c.id, mode: "daily", trigger: "schedule" };
    const id = await boss.send(FLEX_SYNC_QUEUE, data, { singletonKey: c.id });
    if (id) ids.push(id);
  }
  return ids;
}
