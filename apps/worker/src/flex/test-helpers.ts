import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Database, schema } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { encryptToken } from "@vtj/flex";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

export const url = process.env.DATABASE_URL;
export const tokenKey = randomBytes(32);

export function readFixture(name: string): string {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../fixtures/flex");
  return readFileSync(resolve(root, name), "utf8");
}

let pool: pg.Pool | undefined;

export async function setupDb(): Promise<void> {
  await runMigrations(url);
  pool = new pg.Pool({ connectionString: url });
}

export async function teardownDb(): Promise<void> {
  await pool?.end();
}

class Rollback extends Error {}

/**
 * Führt den Test in einer Transaktion aus, die am Ende zurückgerollt wird.
 * Transaktionen im getesteten Code werden darin zu Savepoints.
 */
export async function inRollback(fn: (db: Database) => Promise<void>): Promise<void> {
  if (!pool) throw new Error("setupDb fehlt");
  const db = drizzle(pool, { schema });
  try {
    await db.transaction(async (tx) => {
      await fn(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

export async function createConnection(
  db: Database,
  values: Partial<typeof schema.flexConnection.$inferInsert> = {},
) {
  const userId = crypto.randomUUID();
  await db.insert(schema.user).values({ id: userId, name: "Test", email: `${userId}@example.com` });
  const [conn] = await db
    .insert(schema.flexConnection)
    .values({
      userId,
      label: "Test",
      kind: "single",
      tokenCiphertext: encryptToken("TESTTOKEN", tokenKey),
      queryIds: { activity: "111" },
      ...values,
    })
    .returning();
  if (!conn) throw new Error("Verbindung nicht angelegt");
  return conn;
}
