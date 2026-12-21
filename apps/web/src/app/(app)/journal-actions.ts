"use server";

import { schema } from "@vtj/db";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import {
  accountOfRefKey,
  cleanComment,
  cleanText,
  LIMITS,
  type NoteKind,
  parseMood,
} from "@/lib/journal";
import { requireUser } from "@/lib/session";

export interface SaveResult {
  ok: boolean;
  error?: string;
}

async function ownsAccount(userId: string, ibkrAccountId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.brokerAccount.id })
    .from(schema.brokerAccount)
    .where(
      and(
        eq(schema.brokerAccount.userId, userId),
        eq(schema.brokerAccount.ibkrAccountId, ibkrAccountId),
      ),
    );
  return row != null;
}

/**
 * Speichert Stimmung und/oder Kommentar eines Trades bzw. einer Bar-Buchung.
 * Felder, die fehlen (`undefined`), bleiben unverändert.
 */
export async function saveTradeNote(input: {
  kind: NoteKind;
  refKey: string;
  mood?: number | null;
  comment?: string | null;
}): Promise<SaveResult> {
  const session = await requireUser();
  const userId = session.user.id;
  if (input.kind !== "order" && input.kind !== "cash") return { ok: false, error: "Ungültig." };
  const refKey = typeof input.refKey === "string" ? input.refKey : "";
  const account = accountOfRefKey(refKey);
  if (!account || refKey.length > LIMITS.key || !(await ownsAccount(userId, account))) {
    return { ok: false, error: "Eintrag nicht gefunden." };
  }
  const set: { mood?: number | null; comment?: string | null } = {};
  if (input.mood !== undefined) set.mood = parseMood(input.mood);
  if (input.comment !== undefined) set.comment = cleanComment(input.comment);
  if (Object.keys(set).length === 0) return { ok: true };

  await db
    .insert(schema.tradeNote)
    .values({ userId, kind: input.kind, refKey, ...set })
    .onConflictDoUpdate({
      target: [schema.tradeNote.userId, schema.tradeNote.kind, schema.tradeNote.refKey],
      set,
    });
  // Leere Einträge nicht aufbewahren.
  await db
    .delete(schema.tradeNote)
    .where(
      and(
        eq(schema.tradeNote.userId, userId),
        eq(schema.tradeNote.kind, input.kind),
        eq(schema.tradeNote.refKey, refKey),
        isNull(schema.tradeNote.mood),
        isNull(schema.tradeNote.comment),
      ),
    );
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Speichert Risikoklasse und/oder Branche eines Basiswerts. */
export async function savePositionNote(input: {
  underlyingKey: string;
  symbol: string;
  riskClass?: string | null;
  sector?: string | null;
}): Promise<SaveResult> {
  const session = await requireUser();
  const userId = session.user.id;
  const underlyingKey = cleanText(input.underlyingKey, LIMITS.key);
  const symbol = cleanText(input.symbol, 60);
  if (!underlyingKey || !symbol) return { ok: false, error: "Ungültig." };
  const set: { riskClass?: string | null; sector?: string | null; symbol: string } = { symbol };
  if (input.riskClass !== undefined) set.riskClass = cleanText(input.riskClass, LIMITS.riskClass);
  if (input.sector !== undefined) set.sector = cleanText(input.sector, LIMITS.sector);

  await db
    .insert(schema.positionNote)
    .values({ userId, underlyingKey, ...set })
    .onConflictDoUpdate({
      target: [schema.positionNote.userId, schema.positionNote.underlyingKey],
      set,
    });
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Setzt bzw. entfernt einen manuellen Kampagnenanfang ("Hier neue Position
 * beginnen") an der ersten Ausführung einer Order. Die abgeleiteten Tabellen
 * des Depots werden verworfen; der Worker rechnet sie beim nächsten Lauf neu,
 * die Oberfläche rechnet sofort.
 */
export async function setCampaignStart(input: {
  ibkrAccountId: string;
  executionKey: string;
  start: boolean;
}): Promise<SaveResult> {
  const session = await requireUser();
  const executionKey = cleanText(input.executionKey, LIMITS.key);
  if (!executionKey || typeof input.ibkrAccountId !== "string") {
    return { ok: false, error: "Ungültig." };
  }
  const [account] = await db
    .select({ id: schema.brokerAccount.id })
    .from(schema.brokerAccount)
    .where(
      and(
        eq(schema.brokerAccount.userId, session.user.id),
        eq(schema.brokerAccount.ibkrAccountId, input.ibkrAccountId),
      ),
    );
  if (!account) return { ok: false, error: "Depot nicht gefunden." };
  await db.transaction(async (tx) => {
    if (input.start) {
      await tx
        .insert(schema.campaignStart)
        .values({ accountId: account.id, ibkrKey: executionKey })
        .onConflictDoNothing();
    } else {
      await tx
        .delete(schema.campaignStart)
        .where(
          and(
            eq(schema.campaignStart.accountId, account.id),
            eq(schema.campaignStart.ibkrKey, executionKey),
          ),
        );
    }
    // Ohne Abgleich-Zeile rechnet der Worker das Depot beim nächsten Lauf neu.
    await tx.delete(schema.accountCheck).where(eq(schema.accountCheck.accountId, account.id));
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
