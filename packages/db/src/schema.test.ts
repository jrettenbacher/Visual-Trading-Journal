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
        .values({ userId, label: "Master", kind: "master", masterAccountId: "F0000001" })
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

  it("speichert Journal-Einträge je Nutzer und IBKR-Schlüssel", async () => {
    await inRollback(async (db) => {
      const userId = await createUser(db);
      await db.insert(schema.tradeNote).values({
        userId,
        kind: "order",
        refKey: "U1|9001|265598",
        mood: 8,
        comment: "Rollover nach Earnings",
      });
      await db
        .insert(schema.tradeNote)
        .values({ userId, kind: "order", refKey: "U1|9001|265598", mood: 3 })
        .onConflictDoUpdate({
          target: [schema.tradeNote.userId, schema.tradeNote.kind, schema.tradeNote.refKey],
          set: { mood: 3 },
        });
      const notes = await db
        .select()
        .from(schema.tradeNote)
        .where(eq(schema.tradeNote.userId, userId));
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ mood: 3, comment: "Rollover nach Earnings" });

      await db
        .insert(schema.positionNote)
        .values({ userId, underlyingKey: "4815747", symbol: "NVDA", riskClass: "A" });
      const [pos] = await db
        .select()
        .from(schema.positionNote)
        .where(eq(schema.positionNote.userId, userId));
      expect(pos).toMatchObject({ symbol: "NVDA", riskClass: "A", sector: null });
    });
  });

  it("lehnt Stimmungen außerhalb von 1–10 ab", async () => {
    await expect(
      inRollback(async (db) => {
        const userId = await createUser(db);
        await db
          .insert(schema.tradeNote)
          .values({ userId, kind: "order", refKey: "U1|1", mood: 11 });
      }),
    ).rejects.toThrow();
    await expect(
      inRollback(async (db) => {
        const userId = await createUser(db);
        await db.insert(schema.tradeNote).values({ userId, kind: "lot", refKey: "U1|1" });
      }),
    ).rejects.toThrow();
  });

  it("ordnet Strategien je Depot und Basiswert höchstens einmal zu", async () => {
    await inRollback(async (db) => {
      const userId = await createUser(db);
      const [account] = await db
        .insert(schema.brokerAccount)
        .values({
          userId,
          ibkrAccountId: `U${userId.slice(0, 7)}`,
          name: "Depot",
          kind: "single",
          baseCurrency: "EUR",
        })
        .returning();
      const [a, b] = await db
        .insert(schema.strategy)
        .values([
          { userId, name: "Grid" },
          { userId, name: "Spreads" },
        ])
        .returning();
      if (!account || !a || !b) throw new Error("nicht angelegt");
      const table = schema.strategyAssignment;
      const key = { accountId: account.id, underlyingKey: "4815747", symbol: "NVDA" };
      await db.insert(table).values({ ...key, strategyId: a.id, since: "2025-01-02" });
      await db
        .insert(table)
        .values({ ...key, strategyId: b.id })
        .onConflictDoUpdate({
          target: [table.accountId, table.underlyingKey],
          set: { strategyId: b.id, since: null },
        });
      const own = () => db.select().from(table).where(eq(table.accountId, account.id));
      expect(await own()).toMatchObject([{ strategyId: b.id, since: null }]);
      // Löschen der Strategie nimmt die Zuordnung mit, das Depot bleibt.
      await db.delete(schema.strategy).where(eq(schema.strategy.id, b.id));
      expect(await own()).toHaveLength(0);
    });
  });

  it("hält Grid-Pläne mit Historie und lehnt unmögliche Werte ab", async () => {
    const setup = async (db: Parameters<Parameters<typeof inRollback>[0]>[0]) => {
      const userId = await createUser(db);
      const [account] = await db
        .insert(schema.brokerAccount)
        .values({
          userId,
          ibkrAccountId: `U${userId.slice(0, 7)}`,
          name: "Depot",
          kind: "single",
          baseCurrency: "EUR",
        })
        .returning();
      const [s] = await db.insert(schema.strategy).values({ userId, name: "Grid" }).returning();
      if (!account || !s) throw new Error("nicht angelegt");
      return {
        strategyId: s.id,
        accountId: account.id,
        underlyingKey: "4815747",
        initial: "239",
        step: "0.05",
        levels: 9,
        contractsPerLevel: 1,
      };
    };
    await inRollback(async (db) => {
      const v = await setup(db);
      const table = schema.strategyGrid;
      await db.insert(table).values([
        { ...v, startedOn: "2025-01-02" },
        { ...v, startedOn: "2025-06-02", initial: "250.5", note: "Neustart" },
      ]);
      const own = () => db.select().from(table).where(eq(table.accountId, v.accountId));
      expect(await own()).toHaveLength(2);
      await db.delete(schema.strategy).where(eq(schema.strategy.id, v.strategyId));
      expect(await own()).toHaveLength(0);
    });
    for (const bad of [{ step: "1" }, { initial: "0" }, { levels: 51 }]) {
      await expect(
        inRollback(async (db) => {
          const v = await setup(db);
          await db.insert(schema.strategyGrid).values({ ...v, ...bad, startedOn: "2025-01-02" });
        }),
      ).rejects.toThrow();
    }
  });

  it("lehnt doppelte Strategienamen eines Nutzers ab, auch bei anderer Schreibweise", async () => {
    await expect(
      inRollback(async (db) => {
        const userId = await createUser(db);
        await db.insert(schema.strategy).values([
          { userId, name: "Grid" },
          { userId, name: "GRID" },
        ]);
      }),
    ).rejects.toThrow();
  });
});
