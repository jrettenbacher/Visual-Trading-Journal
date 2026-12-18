import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "./migrate.ts";
import * as schema from "./schema/index.ts";

const url = process.env.DATABASE_URL;
type Db = NodePgDatabase<typeof schema>;

/** Integrationstest gegen echtes Postgres; läuft nur, wenn DATABASE_URL gesetzt ist. */
describe.skipIf(!url)("Schema Depots", () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    await runMigrations(url);
    pool = new pg.Pool({ connectionString: url });
  });

  afterAll(async () => {
    await pool?.end();
  });

  /** Führt den Test in einer Transaktion aus, die am Ende zurückgerollt wird. */
  async function inRollback(fn: (db: Db) => Promise<void>) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await fn(drizzle(client, { schema }));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  async function createUser(db: Db) {
    const id = crypto.randomUUID();
    await db.insert(schema.user).values({ id, name: "Test", email: `${id}@example.com` });
    return id;
  }

  it("legt ein Master-Konto mit Unterkonten und eine Gruppe an", async () => {
    await inRollback(async (db) => {
      const userId = await createUser(db);
      const [conn] = await db
        .insert(schema.flexConnection)
<<<<<<< HEAD
        .values({ userId, label: "Master", kind: "master", masterAccountId: "F0000001" })
=======
        .values({ userId, label: "Master", kind: "master" })
>>>>>>> origin/main
        .returning();
      const [master] = await db
        .insert(schema.brokerAccount)
        .values({
          userId,
          flexConnectionId: conn?.id,
          ibkrAccountId: `F${userId.slice(0, 7)}`,
          name: "Master",
          kind: "master",
          baseCurrency: "EUR",
        })
        .returning();
      const subs = await db
        .insert(schema.brokerAccount)
        .values(
          ["1", "2"].map((n) => ({
            userId,
            flexConnectionId: conn?.id,
            ibkrAccountId: `U${n}${userId.slice(0, 6)}`,
            name: `Unterkonto ${n}`,
            kind: "sub" as const,
            parentId: master?.id,
            baseCurrency: "USD",
            displayCurrency: "USD" as const,
          })),
        )
        .returning();
      expect(subs).toHaveLength(2);

      const [group] = await db
        .insert(schema.accountGroup)
        .values({ userId, name: "GmbH gesamt" })
        .returning();
      await db
        .insert(schema.accountGroupMember)
        .values(subs.map((s) => ({ groupId: group?.id as string, accountId: s.id })));

      const children = await db
        .select()
        .from(schema.brokerAccount)
        .where(eq(schema.brokerAccount.parentId, master?.id as string));
      expect(children.map((c) => c.displayCurrency)).toEqual(["USD", "USD"]);
      expect(master?.displayCurrency).toBe("EUR");
    });
  });

  it("verlangt bei Unterkonten ein Master-Konto", async () => {
    await expect(
      inRollback(async (db) => {
        const userId = await createUser(db);
        await db.insert(schema.brokerAccount).values({
          userId,
          ibkrAccountId: `U${userId.slice(0, 7)}`,
          name: "Ohne Master",
          kind: "sub",
          baseCurrency: "USD",
        });
      }),
    ).rejects.toThrow();
  });

  it("lehnt ungültige Basiswährungen ab", async () => {
    await expect(
      inRollback(async (db) => {
        const userId = await createUser(db);
        await db.insert(schema.brokerAccount).values({
          userId,
          ibkrAccountId: `U${userId.slice(0, 7)}`,
          name: "Falsch",
          kind: "single",
          baseCurrency: "euro",
        });
      }),
    ).rejects.toThrow();
  });
});
