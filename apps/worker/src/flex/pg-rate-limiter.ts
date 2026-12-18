import { type Database, schema } from "@vtj/db";
import {
  IBKR_FLEX_POLICY,
  type RateLimiter,
  type RateLimitPolicy,
  realSleep,
  type Sleep,
  waitTimeMs,
} from "@vtj/flex";
import { and, eq, gt, lt, sql } from "drizzle-orm";

/**
 * Drosselung je Flex-Verbindung über Postgres: gilt auch, wenn mehrere
 * Worker-Prozesse (oder ein manueller Lauf) gleichzeitig dieselbe Verbindung
 * nutzen. Ein Advisory-Lock je Verbindung macht Prüfen und Eintragen atomar.
 * Schlüssel ist die ID der Flex-Verbindung.
 */
export class PgRateLimiter implements RateLimiter {
  constructor(
    private readonly db: Database,
    private readonly policy: RateLimitPolicy = IBKR_FLEX_POLICY,
    private readonly sleep: Sleep = realSleep,
    private readonly now: () => number = Date.now,
  ) {}

  async acquire(connectionId: string): Promise<void> {
    for (;;) {
      const wait = await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`flex-request:${connectionId}`}))`,
        );
        const now = this.now();
        const rows = await tx
          .select({ at: schema.flexRequest.requestedAt })
          .from(schema.flexRequest)
          .where(
            and(
              eq(schema.flexRequest.connectionId, connectionId),
              gt(schema.flexRequest.requestedAt, new Date(now - this.policy.windowMs)),
            ),
          );
        const w = waitTimeMs(
          rows.map((r) => r.at.getTime()),
          now,
          this.policy,
        );
        if (w > 0) return w;
        await tx.insert(schema.flexRequest).values({ connectionId, requestedAt: new Date(now) });
        await tx
          .delete(schema.flexRequest)
          .where(
            and(
              eq(schema.flexRequest.connectionId, connectionId),
              lt(schema.flexRequest.requestedAt, new Date(now - 86_400_000)),
            ),
          );
        return 0;
      });
      if (wait <= 0) return;
      await this.sleep(wait);
    }
  }
}
