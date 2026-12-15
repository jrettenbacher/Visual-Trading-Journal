import { createDb, createPool, type Database } from "@vtj/db";

const globalForDb = globalThis as unknown as { vtjDb?: Database };

/**
 * Eine Datenbankverbindung je Prozess. Der Pool verbindet sich erst bei der
 * ersten Abfrage, deshalb funktioniert `next build` auch ohne DATABASE_URL.
 */
export const db: Database =
  globalForDb.vtjDb ?? createDb(createPool(process.env.DATABASE_URL ?? ""));

if (process.env.NODE_ENV !== "production") globalForDb.vtjDb = db;
