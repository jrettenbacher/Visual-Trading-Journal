import { createDb, createPool, type Database } from "@vtj/db";
import { PgBoss } from "pg-boss";
import { type HeartbeatData, handleHeartbeat, QUEUES } from "./jobs.ts";

export interface Worker {
  boss: PgBoss;
  db: Database;
  stop(): Promise<void>;
}

export async function startWorker(connectionString: string): Promise<Worker> {
  const pool = createPool(connectionString);
  const db = createDb(pool);
  const boss = new PgBoss({ connectionString, application_name: "vtj-worker" });
  boss.on("error", (err) => console.error("pg-boss", err));
  await boss.start();

  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name);
  }

  await boss.work<HeartbeatData>(QUEUES.heartbeat, async (jobs) => {
    for (const job of jobs) await handleHeartbeat(db, job.data);
  });

  return {
    boss,
    db,
    async stop() {
      await boss.stop({ graceful: true, timeout: 30_000 });
      await pool.end();
    },
  };
}

export interface JobRef {
  queue: string;
  id: string;
}

const FINAL_STATES = new Set(["completed", "failed", "cancelled"]);

/**
 * Wartet, bis die angegebenen Jobs fertig sind. Schlägt ein Job fehl, wirft
 * die Funktion, damit der Container Apps Job als fehlgeschlagen gilt.
 */
export async function waitForJobs(
  boss: PgBoss,
  jobs: readonly JobRef[],
  timeoutMs = 10 * 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const open = new Map(jobs.map((j) => [j.id, j]));
  while (open.size > 0) {
    for (const ref of [...open.values()]) {
      const [job] = await boss.findJobs(ref.queue, { id: ref.id });
      if (!job) throw new Error(`Job ${ref.id} in ${ref.queue} nicht gefunden`);
      if (!FINAL_STATES.has(job.state)) continue;
      open.delete(ref.id);
      if (job.state !== "completed") {
        throw new Error(`Job ${ref.id} in ${ref.queue} endete mit Status ${job.state}`);
      }
    }
    if (open.size === 0) return;
    if (Date.now() > deadline) throw new Error("Zeitüberschreitung beim Warten auf Jobs");
    await new Promise((r) => setTimeout(r, 500));
  }
}
