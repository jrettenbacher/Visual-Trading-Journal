import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import pg from "pg";
import type { BlobStore } from "./blob.ts";
import { emitOps, OPS_EVENTS } from "./events.ts";

/**
 * Logische Sicherung der Datenbank zusätzlich zu den automatischen Backups
 * von Azure (Wiederherstellung auf einen Zeitpunkt, 14 Tage).
 *
 * backup:       zählt alle Tabellen und schreibt mit pg_dump denselben
 *               Datenbankstand (exportierter Snapshot) als Custom-Format in den
 *               Storage Account, daneben ein Manifest mit Zeilenzahlen und
 *               Prüfsumme.
 * restore-test: lädt die neueste Sicherung, prüft die Prüfsumme, spielt sie in
 *               eine Wegwerf-Datenbank auf demselben Server ein und vergleicht
 *               Tabellen und Zeilenzahlen mit dem Manifest. Danach wird die
 *               Wegwerf-Datenbank gelöscht.
 *
 * Die Sicherung enthält die Flex-Tokens nur verschlüsselt; der Schlüssel
 * liegt im Key Vault und nie in der Sicherung.
 */

export const BACKUP_PREFIX = "vtj/";
export const RESTORE_TEST_DATABASE = "vtj_restore_test";
/** Ältere Sicherungen lässt der Wiederherstellungstest nicht gelten. */
export const MAX_BACKUP_AGE_HOURS = 72;

/** Schemas, die gesichert und verglichen werden. */
const SCHEMAS = ["public", "drizzle", "pgboss"];

export interface BackupManifest {
  version: 1;
  createdAt: string;
  dump: string;
  sha256: string;
  bytes: number;
  /** Zeilen je Tabelle ("schema.tabelle") im gesicherten Stand. */
  tables: Record<string, number>;
  /** Zeitstempel der letzten angewendeten Drizzle-Migration. */
  lastMigration: string | null;
}

export type RunCommand = (
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  input?: Buffer,
) => Promise<Buffer>;

/** Startet ein Programm, schreibt optional input nach stdin und liefert stdout; Fehler mit stderr. */
export const runCommand: RunCommand = (cmd, args, env, input) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", (d: Buffer) => out.push(d));
    child.stderr?.on("data", (d: Buffer) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} endete mit ${code}: ${Buffer.concat(err).toString().trim()}`));
    });
    if (input && child.stdin) {
      // Bricht das Programm vorzeitig ab, meldet close den Fehler.
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
  });

/**
 * Verbindungsdaten für pg_dump/pg_restore als PG*-Umgebungsvariablen, damit
 * das Passwort nicht in der Prozessliste steht. sslmode=verify-full prüft
 * gegen die Zertifikate des Systems.
 */
export function libpqEnv(databaseUrl: string, database?: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  const sslmode = u.searchParams.get("sslmode");
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database ?? decodeURIComponent(u.pathname.slice(1)),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
    ...(sslmode === "verify-full" || sslmode === "verify-ca" ? { PGSSLROOTCERT: "system" } : {}),
    PGAPPNAME: "vtj-backup",
  };
}

/** Dieselbe Verbindungs-URL mit anderer Datenbank. */
export function withDatabase(databaseUrl: string, database: string): string {
  const u = new URL(databaseUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

export function backupName(now: Date): string {
  const stamp = now
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replace(/:/g, "-");
  return `${BACKUP_PREFIX}${stamp.slice(0, 4)}/${stamp.slice(5, 7)}/vtj-${stamp}.dump`;
}

/** Zeilen je Tabelle in den gesicherten Schemas, im aktuellen Snapshot der Verbindung. */
async function countTables(client: pg.Client): Promise<Record<string, number>> {
  const { rows } = await client.query<{ schema: string; name: string }>(
    `select table_schema as schema, table_name as name from information_schema.tables
     where table_type = 'BASE TABLE' and table_schema = any($1)
     order by 1, 2`,
    [SCHEMAS],
  );
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const ident = `${client.escapeIdentifier(r.schema)}.${client.escapeIdentifier(r.name)}`;
    const res = await client.query<{ n: string }>(`select count(*)::text as n from ${ident}`);
    counts[`${r.schema}.${r.name}`] = Number(res.rows[0]?.n ?? 0);
  }
  return counts;
}

async function lastMigration(client: pg.Client): Promise<string | null> {
  try {
    const { rows } = await client.query<{ created_at: string }>(
      "select max(created_at)::text as created_at from drizzle.__drizzle_migrations",
    );
    return rows[0]?.created_at ?? null;
  } catch {
    return null;
  }
}

export interface BackupDeps {
  databaseUrl: string;
  store: BlobStore;
  run?: RunCommand;
  now?: Date;
}

export async function runBackup(deps: BackupDeps): Promise<BackupManifest> {
  const run = deps.run ?? runCommand;
  const now = deps.now ?? new Date();
  const client = new pg.Client({ connectionString: deps.databaseUrl });
  await client.connect();
  let tables: Record<string, number>;
  let migration: string | null;
  let dump: Buffer;
  try {
    // Zählung und pg_dump sehen denselben Stand: Snapshot exportieren und
    // die Transaktion offen halten, bis pg_dump fertig ist.
    await client.query("begin isolation level repeatable read read only");
    const snap = await client.query<{ id: string }>("select pg_export_snapshot() as id");
    const snapshot = snap.rows[0]?.id;
    if (!snapshot) throw new Error("Snapshot konnte nicht exportiert werden");
    tables = await countTables(client);
    migration = await lastMigration(client);
    dump = await run(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", `--snapshot=${snapshot}`],
      libpqEnv(deps.databaseUrl),
    );
    await client.query("commit");
  } finally {
    await client.end();
  }

  const name = backupName(now);
  const manifest: BackupManifest = {
    version: 1,
    createdAt: now.toISOString(),
    dump: name,
    sha256: createHash("sha256").update(dump).digest("hex"),
    bytes: dump.byteLength,
    tables,
    lastMigration: migration,
  };
  await deps.store.upload(name, dump, "application/octet-stream");
  await deps.store.upload(
    manifestName(name),
    Buffer.from(JSON.stringify(manifest, null, 2)),
    "application/json",
  );
  emitOps(OPS_EVENTS.backupSucceeded, {
    dump: name,
    bytes: manifest.bytes,
    tables: Object.keys(tables).length,
    rows: totalRows(tables),
  });
  return manifest;
}

export function manifestName(dump: string): string {
  return dump.replace(/\.dump$/, ".json");
}

function totalRows(tables: Record<string, number>): number {
  return Object.values(tables).reduce((a, b) => a + b, 0);
}

/** Unterschiede zwischen Manifest und wiederhergestellter Datenbank; leer = in Ordnung. */
export function compareTables(
  expected: Record<string, number>,
  actual: Record<string, number>,
): string[] {
  const problems: string[] = [];
  for (const [table, n] of Object.entries(expected)) {
    if (!(table in actual)) problems.push(`${table} fehlt`);
    else if (actual[table] !== n) problems.push(`${table}: ${actual[table]} statt ${n} Zeilen`);
  }
  for (const table of Object.keys(actual)) {
    if (!(table in expected)) problems.push(`${table} ist nicht im Manifest`);
  }
  return problems;
}

export interface RestoreResult {
  dump: string;
  ageHours: number;
  tables: number;
  rows: number;
}

interface LoadedBackup {
  name: string;
  manifest: BackupManifest;
  dump: Buffer;
  ageHours: number;
}

/** Lädt eine Sicherung samt Manifest ("latest" = neueste) und prüft die Prüfsumme. */
async function loadBackup(
  store: BlobStore,
  which: string,
  now: Date,
  maxAgeHours = Number.POSITIVE_INFINITY,
): Promise<LoadedBackup> {
  let name = which;
  if (which === "latest") {
    const items = await store.list(BACKUP_PREFIX);
    const names = new Set(items.map((i) => i.name));
    const latest = items
      .filter((i) => i.name.endsWith(".dump") && names.has(manifestName(i.name)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .at(-1);
    if (!latest) throw new Error("Keine Sicherung mit Manifest gefunden");
    name = latest.name;
  }
  const manifest = JSON.parse(
    Buffer.from(await store.download(manifestName(name))).toString("utf8"),
  ) as BackupManifest;
  const ageHours = Math.floor((now.getTime() - Date.parse(manifest.createdAt)) / 3_600_000);
  if (ageHours > maxAgeHours) throw new Error(`Sicherung ${name} ist ${ageHours} Stunden alt`);
  const dump = Buffer.from(await store.download(name));
  const sha = createHash("sha256").update(dump).digest("hex");
  if (sha !== manifest.sha256) throw new Error(`Prüfsumme von ${name} stimmt nicht`);
  return { name, manifest, dump, ageHours };
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Zeilenzahlen und letzte Migration einer Datenbank mit dem Manifest vergleichen. */
async function verifyAgainstManifest(
  url: string,
  manifest: BackupManifest,
): Promise<Record<string, number>> {
  const { actual, migration } = await withClient(url, async (c) => ({
    actual: await countTables(c),
    migration: await lastMigration(c),
  }));
  const problems = compareTables(manifest.tables, actual);
  if (migration !== manifest.lastMigration) {
    problems.push(`Migration ${migration} statt ${manifest.lastMigration}`);
  }
  if (problems.length > 0) {
    throw new Error(`Wiederherstellung weicht ab: ${problems.slice(0, 10).join("; ")}`);
  }
  return actual;
}

/**
 * Vor dem Einspielen in Produktion: alle Objekte der App löschen. Die Schemas
 * drizzle und pgboss ganz, im Schema public Tabellen, Sichten, Sequenzen,
 * Funktionen und eigene Typen (public selbst gehört dem Datenbankbesitzer und
 * bleibt). Läuft in derselben Transaktion wie das Einspielen.
 */
const RESET_SQL = `
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS pgboss CASCADE;
DO $reset$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid::regclass AS name, c.relkind FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('e', 'i', 'a'))
  LOOP
    EXECUTE format('DROP %s IF EXISTS %s CASCADE',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'S' THEN 'SEQUENCE' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.name);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS name FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP ROUTINE IF EXISTS %s CASCADE', r.name);
  END LOOP;
  FOR r IN SELECT t.oid::regtype AS name FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c', 'r', 'm')
      AND (t.typtype <> 'c' OR (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype IN ('e', 'i'))
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS %s CASCADE', r.name);
  END LOOP;
END
$reset$;
`;

const RESTORE_ARGS = ["--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction"];

/** Spielt eine Sicherung in die Wegwerf-Datenbank ein, prüft sie und löscht die Datenbank wieder. */
async function restoreIntoScratch(
  deps: BackupDeps,
  backup: LoadedBackup,
): Promise<Record<string, number>> {
  const run = deps.run ?? runCommand;
  await withClient(deps.databaseUrl, async (c) => {
    const db = c.escapeIdentifier(RESTORE_TEST_DATABASE);
    await c.query(`drop database if exists ${db} with (force)`);
    await c.query(`create database ${db}`);
  });
  try {
    // pg_restore liest die Sicherung von stdin, im Container entsteht keine Datei.
    await run(
      "pg_restore",
      [...RESTORE_ARGS, `--dbname=${RESTORE_TEST_DATABASE}`],
      libpqEnv(deps.databaseUrl, RESTORE_TEST_DATABASE),
      backup.dump,
    );
    return await verifyAgainstManifest(
      withDatabase(deps.databaseUrl, RESTORE_TEST_DATABASE),
      backup.manifest,
    );
  } finally {
    await withClient(deps.databaseUrl, (c) =>
      c.query(`drop database if exists ${c.escapeIdentifier(RESTORE_TEST_DATABASE)} with (force)`),
    );
  }
}

/** Monatlicher Test: neueste Sicherung einspielen und mit dem Manifest vergleichen. */
export async function runRestoreTest(deps: BackupDeps): Promise<RestoreResult> {
  const backup = await loadBackup(
    deps.store,
    "latest",
    deps.now ?? new Date(),
    MAX_BACKUP_AGE_HOURS,
  );
  const actual = await restoreIntoScratch(deps, backup);
  const result = {
    dump: backup.name,
    ageHours: backup.ageHours,
    tables: Object.keys(actual).length,
    rows: totalRows(actual),
  };
  emitOps(OPS_EVENTS.restoreTestSucceeded, { ...result });
  return result;
}

/**
 * Notfall: setzt die Produktionsdatenbank auf den Stand einer Sicherung zurück.
 *
 * 1. Sicherung laden, Prüfsumme prüfen und in der Wegwerf-Datenbank testen.
 * 2. Den aktuellen Stand sichern, damit sich auch die Wiederherstellung
 *    rückgängig machen lässt.
 * 3. In einer einzigen Transaktion alle Objekte der App löschen (sie gehören
 *    dem Datenbanknutzer, der die Migrationen ausführt) und die Sicherung
 *    einspielen: scheitert etwas, bleibt die Datenbank, wie sie war. Tabellen
 *    aus späteren Migrationen verschwinden dabei; der nächste migrate-Lauf
 *    legt sie wieder an.
 * 4. Zeilenzahlen mit dem Manifest vergleichen.
 */
export async function restoreProduction(
  deps: BackupDeps,
  which: string,
): Promise<RestoreResult & { safetyBackup: string }> {
  const run = deps.run ?? runCommand;
  const now = deps.now ?? new Date();
  const backup = await loadBackup(deps.store, which, now);
  await restoreIntoScratch(deps, backup);
  const safety = await runBackup({ ...deps, now: new Date(Math.max(now.getTime(), Date.now())) });
  const env = libpqEnv(deps.databaseUrl);
  const script = await run(
    "pg_restore",
    ["--no-owner", "--no-privileges", "--file=-"],
    env,
    backup.dump,
  );
  await run(
    "psql",
    ["--no-psqlrc", "--quiet", "--single-transaction", "--set=ON_ERROR_STOP=1"],
    env,
    Buffer.concat([Buffer.from(RESET_SQL), script]),
  );
  const actual = await verifyAgainstManifest(deps.databaseUrl, backup.manifest);
  return {
    dump: backup.name,
    ageHours: backup.ageHours,
    tables: Object.keys(actual).length,
    rows: totalRows(actual),
    safetyBackup: safety.dump,
  };
}
