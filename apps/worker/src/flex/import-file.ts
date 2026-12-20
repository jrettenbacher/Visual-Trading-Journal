import { readFileSync } from "node:fs";
import { type Database, schema } from "@vtj/db";
import { parseFlexXml } from "@vtj/flex";
import { and, eq, isNull } from "drizzle-orm";
import { recomputeConnection } from "../core/recompute.ts";
import { ingestStatement } from "./ingest.ts";

export const FILE_CONNECTION_LABEL = "Datei-Import";

/**
 * Importiert Flex-XML-Dateien von der Festplatte für einen Nutzer (lokale
 * Entwicklung, Demo-Daten, E2E-Tests) und rechnet danach neu. Die Dateien
 * hängen an einer Verbindung ohne Token ("Datei-Import"), die nie bei IBKR
 * abruft.
 */
export async function importFiles(
  db: Database,
  email: string,
  files: string[],
): Promise<{ connectionId: string; accounts: string[] }> {
  const [user] = await db.select().from(schema.user).where(eq(schema.user.email, email));
  if (!user) throw new Error(`Kein Nutzer mit E-Mail ${email}`);
  let [connection] = await db
    .select()
    .from(schema.flexConnection)
    .where(
      and(
        eq(schema.flexConnection.userId, user.id),
        eq(schema.flexConnection.label, FILE_CONNECTION_LABEL),
        isNull(schema.flexConnection.tokenCiphertext),
      ),
    );
  if (!connection) {
    [connection] = await db
      .insert(schema.flexConnection)
      .values({ userId: user.id, label: FILE_CONNECTION_LABEL, kind: "single", status: "ok" })
      .returning();
  }
  if (!connection) throw new Error("Verbindung nicht angelegt");

  const accounts = new Set<string>();
  for (const file of files) {
    const xml = readFileSync(file, "utf8");
    const report = parseFlexXml(xml);
    const dates = report.statements.flatMap((s) => [s.fromDate, s.toDate]).filter((d) => d != null);
    const sorted = [...dates].sort();
    const today = new Date().toISOString().slice(0, 10);
    const result = await ingestStatement(db, {
      connection,
      xml,
      range: { from: sorted[0] ?? today, to: sorted[sorted.length - 1] ?? today },
      mode: "backfill",
    });
    for (const a of result.accounts) accounts.add(a);
  }
  await recomputeConnection(db, connection.id);
  return { connectionId: connection.id, accounts: [...accounts] };
}
