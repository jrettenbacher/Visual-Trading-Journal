<<<<<<< HEAD
import { createDb, createPool, type Database, schema } from "@vtj/db";
import {
  FLEX_SYNC_QUEUE_OPTIONS,
  FlexClient,
  type FlexClientOptions,
  type FlexSyncJob,
  tokenKeyFromEnv,
} from "@vtj/flex";
import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { PgRateLimiter } from "./flex/pg-rate-limiter.ts";
import { runFlexSync } from "./flex/sync.ts";
=======
import { createDb, createPool, type Database } from "@vtj/db";
import { PgBoss } from "pg-boss";
>>>>>>> origin/main
import { type HeartbeatData, handleHeartbeat, QUEUES } from "./jobs.ts";

export interface Worker {
  boss: PgBoss;
  db: Database;
  stop(): Promise<void>;
}

<<<<<<< HEAD
export interface WorkerOptions {
  /** Für Tests: eigener fetch statt IBKR, kürzere Wartezeiten. */
  flexClient?: Partial<FlexClientOptions>;
  /** Backfill hält nach diesem Zeitpunkt (ms) zwischen zwei Blöcken an und plant sich neu ein. */
  deadline?: number;
}

export async function startWorker(
  connectionString: string,
  options: WorkerOptions = {},
): Promise<Worker> {
=======
export async function startWorker(connectionString: string): Promise<Worker> {
>>>>>>> origin/main
  const pool = createPool(connectionString);
  const db = createDb(pool);
  const boss = new PgBoss({ connectionString, application_name: "vtj-worker" });
  boss.on("error", (err) => console.error("pg-boss", err));
  await boss.start();

<<<<<<< HEAD
  await boss.createQueue(QUEUES.heartbeat);
  await boss.createQueue(QUEUES.flexSync, { ...FLEX_SYNC_QUEUE_OPTIONS });
=======
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name);
  }
>>>>>>> origin/main

  await boss.work<HeartbeatData>(QUEUES.heartbeat, async (jobs) => {
    for (const job of jobs) await handleHeartbeat(db, job.data);
  });

<<<<<<< HEAD
  const client = new FlexClient({ limiter: new PgRateLimiter(db), ...options.flexClient });
  // Mehrere Verbindungen parallel; je Verbindung sorgt die Queue-Policy für höchstens einen Job.
  await boss.work<FlexSyncJob>(QUEUES.flexSync, { localConcurrency: 3 }, async ([job]) => {
    if (!job) return;
    const result = await runFlexSync(
      { db, client, tokenKey: tokenKeyFromEnv(), deadline: options.deadline },
      job.data,
    );
    await db.insert(schema.auditLog).values({
      action: "flex.sync",
      detail: {
        connectionId: job.data.connectionId,
        mode: job.data.mode,
        trigger: job.data.trigger,
        imported: result.imported.length,
        skipped: result.skipped.length,
        paused: result.paused ?? false,
        error: result.error ?? null,
      },
    });
    if (result.paused) {
      // In fünf Minuten weiter; bis dahin hat der nächste Lauf übernommen.
      await boss.send(QUEUES.flexSync, job.data, {
        singletonKey: job.data.connectionId,
        startAfter: 300,
      });
    }
  });

=======
>>>>>>> origin/main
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
<<<<<<< HEAD

/**
 * Wartet, bis eine Warteschlange nichts mehr zu tun hat: keine aktiven Jobs
 * und keine, die schon starten dürften. Wiederholungen und angehaltene
 * Backfills, die erst später fällig sind, übernimmt ein späterer Lauf.
 */
export async function waitForQueueIdle(
  db: Database,
  queue: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await db.execute<{ busy: number }>(sql`
      select count(*)::int as busy from pgboss.job
      where name = ${queue}
        and (state = 'active' or (state in ('created', 'retry') and start_after <= now()))`);
    if ((result.rows[0]?.busy ?? 0) === 0) return;
    if (Date.now() > deadline) {
      throw new Error(`Zeitüberschreitung: ${queue} ist nach ${timeoutMs / 1000} s nicht leer`);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
}
=======
>>>>>>> origin/main
