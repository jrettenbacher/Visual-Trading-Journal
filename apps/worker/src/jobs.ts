import { type Database, schema } from "@vtj/db";
import { FLEX_SYNC_QUEUE } from "@vtj/flex";

/** Alle Warteschlangen des Workers. Flex-Importe laufen je Verbindung (gedrosselt je Token). */
export const QUEUES = {
  heartbeat: "system-heartbeat",
  flexSync: FLEX_SYNC_QUEUE,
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
