import { type Database, schema } from "@vtj/db";

/**
 * Alle Warteschlangen des Workers. Ab M1 kommen hier Import und Backfill
 * je Flex-Verbindung dazu (gedrosselt je Token, nicht je Depot).
 */
export const QUEUES = {
  heartbeat: "system-heartbeat",
} as const;

export interface HeartbeatData {
  trigger: "run-once" | "serve" | "test";
}

/** Prüft die Kette Container, Datenbank und Warteschlange und schreibt einen Eintrag ins Audit-Log. */
export async function handleHeartbeat(db: Database, data: HeartbeatData): Promise<void> {
  await db.insert(schema.auditLog).values({
    action: "worker.heartbeat",
    detail: { trigger: data.trigger, at: new Date().toISOString() },
  });
}
