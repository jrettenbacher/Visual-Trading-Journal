import { execFileSync } from "node:child_process";
import { runMigrations } from "@vtj/db/migrate";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupDb, teardownDb, url } from "../flex/test-helpers.ts";
import {
  RESTORE_TEST_DATABASE,
  restoreProduction,
  runBackup,
  runRestoreTest,
  withDatabase,
} from "./backup.ts";
import type { BlobItem, BlobStore } from "./blob.ts";

class MemoryStore implements BlobStore {
  files = new Map<string, Uint8Array>();
  async upload(name: string, body: Uint8Array): Promise<void> {
    this.files.set(name, new Uint8Array(body));
  }
  async download(name: string): Promise<Uint8Array> {
    const f = this.files.get(name);
    if (!f) throw new Error(`${name} fehlt`);
    return f;
  }
  async list(prefix: string): Promise<BlobItem[]> {
    return [...this.files.entries()]
      .filter(([n]) => n.startsWith(prefix))
      .map(([name, b]) => ({ name, size: b.byteLength, lastModified: new Date() }));
  }
}

function major(text: string): number {
  return Number(/(\d+)/.exec(text)?.[1] ?? 0);
}

async function serverMajor(): Promise<number> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const r = await c.query<{ v: number }>(
      "select current_setting('server_version_num')::int / 10000 as v",
    );
    return r.rows[0]?.v ?? 0;
  } finally {
    await c.end();
  }
}

function clientMajor(): number {
  try {
    return major(execFileSync("pg_dump", ["--version"]).toString().replace(/^\D+/, ""));
  } catch {
    return 0;
  }
}

/**
 * Sicherung und Wiederherstellung gegen die Testdatenbank. Braucht pg_dump in
 * mindestens der Version des Servers; sonst wird der Test übersprungen.
 */
describe.skipIf(!url)("Sicherung und Wiederherstellungstest", async () => {
  const usable = url ? clientMajor() >= (await serverMajor()) : false;

  beforeAll(setupDb);
  afterAll(teardownDb);

  it.skipIf(!usable)("sichert, spielt in eine Wegwerf-Datenbank ein und vergleicht", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new MemoryStore();
    const now = new Date();
    const manifest = await runBackup({ databaseUrl: url as string, store, now });
    expect(manifest.tables["public.flex_connection"]).toBeTypeOf("number");
    expect(manifest.tables["drizzle.__drizzle_migrations"]).toBeGreaterThan(0);
    expect(manifest.lastMigration).not.toBeNull();
    expect(store.files.size).toBe(2);

    const result = await runRestoreTest({ databaseUrl: url as string, store, now });
    expect(result.tables).toBe(Object.keys(manifest.tables).length);

    // Die Wegwerf-Datenbank ist wieder weg.
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    const r = await c.query("select 1 from pg_database where datname = $1", [
      RESTORE_TEST_DATABASE,
    ]);
    await c.end();
    expect(r.rowCount).toBe(0);

    const events = log.mock.calls.map((a) => JSON.parse(String(a[0])).event);
    expect(events).toEqual(["backup.succeeded", "restore_test.succeeded"]);
    log.mockRestore();
  });

  it.skipIf(!usable)(
    "setzt eine Datenbank auf eine Sicherung zurück und sichert vorher",
    async () => {
      // Eigene Datenbank, damit parallele Tests nicht betroffen sind.
      const name = "vtj_restore_prod_test";
      const exec = (sql: string) =>
        (async () => {
          const c = new pg.Client({ connectionString: url });
          await c.connect();
          try {
            await c.query(sql);
          } finally {
            await c.end();
          }
        })();
      await exec(`drop database if exists ${name} with (force)`);
      await exec(`create database ${name}`);
      const prod = withDatabase(url as string, name);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        await runMigrations(prod);
        const q = async (sql: string) => {
          const c = new pg.Client({ connectionString: prod });
          await c.connect();
          try {
            return (await c.query(sql)).rows;
          } finally {
            await c.end();
          }
        };
        await q(
          "insert into \"user\" (id, name, email) values ('u1', 'Vorher', 'vorher@example.com')",
        );
        const store = new MemoryStore();
        const first = await runBackup({
          databaseUrl: prod,
          store,
          now: new Date("2026-12-20T02:30:00Z"),
        });

        // Danach: Daten geändert und eine Tabelle aus einer "späteren Migration".
        await q("update \"user\" set name = 'Nachher'");
        await q("create table spaeter (id int)");

        const r = await restoreProduction(
          { databaseUrl: prod, store, now: new Date("2026-12-20T09:00:00Z") },
          first.dump,
        );
        expect(r.dump).toBe(first.dump);
        expect(r.safetyBackup).not.toBe(first.dump);
        expect(store.files.has(r.safetyBackup)).toBe(true);
        expect(await q('select name from "user"')).toEqual([{ name: "Vorher" }]);
        expect(await q("select to_regclass('public.spaeter') as t")).toEqual([{ t: null }]);
        // Migrationen laufen danach ohne Fehler.
        await runMigrations(prod);
      } finally {
        log.mockRestore();
        await exec(`drop database if exists ${name} with (force)`);
      }
    },
  );

  it("lehnt eine veränderte Sicherung ab", async () => {
    const store = new MemoryStore();
    const name = "vtj/2026/12/vtj-2026-12-20T02-30-00Z";
    await store.upload(`${name}.dump`, new Uint8Array([1, 2, 3]));
    await store.upload(
      `${name}.json`,
      Buffer.from(JSON.stringify({ createdAt: "2026-12-20T02:30:00Z", sha256: "00", tables: {} })),
    );
    await expect(
      runRestoreTest({ databaseUrl: url as string, store, now: new Date("2026-12-20T05:00:00Z") }),
    ).rejects.toThrow(/Prüfsumme/);
    await expect(
      runRestoreTest({ databaseUrl: url as string, store, now: new Date("2026-12-24T05:00:00Z") }),
    ).rejects.toThrow(/Stunden alt/);
  });

  it("meldet fehlende Sicherungen", async () => {
    await expect(
      runRestoreTest({ databaseUrl: url as string, store: new MemoryStore() }),
    ).rejects.toThrow(/Keine Sicherung/);
  });
});
