import { schema } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { QUEUES } from "./jobs.ts";
import { startWorker, waitForJobs } from "./worker.ts";

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Worker", () => {
  it("arbeitet einen Heartbeat-Job über pg-boss ab", async () => {
    await runMigrations(url);
    const worker = await startWorker(url as string);
    try {
      const id = await worker.boss.send(QUEUES.heartbeat, { trigger: "test" });
      expect(id).toBeTruthy();
      await waitForJobs(worker.boss, [{ queue: QUEUES.heartbeat, id: id as string }], 30_000);
      const rows = await worker.db
        .select()
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.action, "worker.heartbeat"),
            sql`${schema.auditLog.detail}->>'trigger' = 'test'`,
          ),
        );
      expect(rows.length).toBeGreaterThan(0);
    } finally {
      await worker.stop();
    }
  }, 60_000);
});
