import { schema } from "@vtj/db";
import { eq } from "drizzle-orm";
import { cache as requestCache } from "react";
import { db } from "./db";
import type { NoteKind } from "./journal";
import type { StrategyBook } from "./strategies";
import { loadStrategies } from "./strategies-db";

export interface PositionNote {
  riskClass: string | null;
  sector: string | null;
}

export interface TradeNote {
  mood: number | null;
  comment: string | null;
}

export interface Journal {
  /** Je Basiswert (`underlyingKey`). */
  positions: Map<string, PositionNote>;
  /** Je Trade (`order`) bzw. Bar-Buchung (`cash`), Schlüssel `kind:refKey`. */
  trades: Map<string, TradeNote>;
  /** Strategien und ihre Zuordnung je Depot und Basiswert. */
  strategies: StrategyBook;
}

export function noteKey(kind: NoteKind, refKey: string): string {
  return `${kind}:${refKey}`;
}

/**
 * Journal-Einträge eines Nutzers. Nicht im Prozess-Cache der Analyse, weil
 * sich Eingaben jederzeit ändern; je Anfrage einmal geladen.
 */
export const loadJournal = requestCache(async (userId: string): Promise<Journal> => {
  const [positions, trades, strategies] = await Promise.all([
    db
      .select({
        underlyingKey: schema.positionNote.underlyingKey,
        riskClass: schema.positionNote.riskClass,
        sector: schema.positionNote.sector,
      })
      .from(schema.positionNote)
      .where(eq(schema.positionNote.userId, userId)),
    db
      .select({
        kind: schema.tradeNote.kind,
        refKey: schema.tradeNote.refKey,
        mood: schema.tradeNote.mood,
        comment: schema.tradeNote.comment,
      })
      .from(schema.tradeNote)
      .where(eq(schema.tradeNote.userId, userId)),
    loadStrategies(userId),
  ]);
  return {
    strategies,
    positions: new Map(
      positions.map((r) => [r.underlyingKey, { riskClass: r.riskClass, sector: r.sector }]),
    ),
    trades: new Map(
      trades.map((r) => [
        noteKey(r.kind as NoteKind, r.refKey),
        { mood: r.mood, comment: r.comment },
      ]),
    ),
  };
});

export const EMPTY_POSITION: PositionNote = { riskClass: null, sector: null };
export const EMPTY_TRADE: TradeNote = { mood: null, comment: null };
