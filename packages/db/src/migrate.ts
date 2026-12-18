import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { requireDatabaseUrl } from "./index.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** Ordner mit den SQL-Migrationen, relativ zu src/ bzw. dist/. */
export const migrationsFolder = resolve(here, "..", "drizzle");

export async function runMigrations(
  connectionString = requireDatabaseUrl(),
  folder = process.env.MIGRATIONS_DIR ?? migrationsFolder,
): Promise<void> {
<<<<<<< HEAD
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    // Parallele Aufrufe (Tests, mehrere Container) warten aufeinander.
    await client.query("select pg_advisory_lock(hashtext('vtj:migrate'))");
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.end();
=======
  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: folder });
  } finally {
    await pool.end();
>>>>>>> origin/main
  }
}
