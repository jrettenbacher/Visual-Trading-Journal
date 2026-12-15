import { FLEX_SYNC_QUEUE, FLEX_SYNC_QUEUE_OPTIONS, type FlexSyncJob } from "@vtj/flex";
import { PgBoss } from "pg-boss";

/**
 * Die Web-App legt nur Jobs an; abgearbeitet werden sie vom Worker. Darum
 * ohne Wartung und Zeitpläne, eine Instanz je Prozess.
 */
const globalForBoss = globalThis as unknown as { vtjBoss?: Promise<PgBoss> };

async function startBoss(): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: process.env.DATABASE_URL ?? "",
    application_name: "vtj-web",
    supervise: false,
    schedule: false,
    max: 2,
  });
  boss.on("error", (err) => console.error("pg-boss", err));
  await boss.start();
  await boss.createQueue(FLEX_SYNC_QUEUE, { ...FLEX_SYNC_QUEUE_OPTIONS });
  return boss;
}

function getBoss(): Promise<PgBoss> {
  if (!globalForBoss.vtjBoss) {
    globalForBoss.vtjBoss = startBoss().catch((err) => {
      globalForBoss.vtjBoss = undefined;
      throw err;
    });
  }
  return globalForBoss.vtjBoss;
}

/** Plant einen Flex-Import; liefert false, wenn für die Verbindung schon einer wartet. */
export async function enqueueFlexSync(job: FlexSyncJob): Promise<boolean> {
  const boss = await getBoss();
  const id = await boss.send(FLEX_SYNC_QUEUE, job, { singletonKey: job.connectionId });
  return id !== null;
}
