import { schema } from "@vtj/db";
import { and, asc, eq } from "drizzle-orm";
import { cache as requestCache } from "react";
import { db } from "./db";
import { assignmentKey, type StrategyBook } from "./strategies";

/** Strategien und Zuordnungen eines Nutzers, je Anfrage einmal geladen. */
export const loadStrategies = requestCache(async (userId: string): Promise<StrategyBook> => {
  const [strategies, assignments] = await Promise.all([
    db
      .select({
        id: schema.strategy.id,
        name: schema.strategy.name,
        summary: schema.strategy.summary,
        docUrl: schema.strategy.docUrl,
      })
      .from(schema.strategy)
      .where(eq(schema.strategy.userId, userId))
      .orderBy(asc(schema.strategy.name)),
    db
      .select({
        strategyId: schema.strategyAssignment.strategyId,
        ibkrAccountId: schema.brokerAccount.ibkrAccountId,
        underlyingKey: schema.strategyAssignment.underlyingKey,
        symbol: schema.strategyAssignment.symbol,
        since: schema.strategyAssignment.since,
      })
      .from(schema.strategyAssignment)
      .innerJoin(
        schema.brokerAccount,
        eq(schema.brokerAccount.id, schema.strategyAssignment.accountId),
      )
      .where(eq(schema.brokerAccount.userId, userId)),
  ]);
  return {
    strategies,
    assignments: new Map(
      assignments.map((a) => [assignmentKey(a.ibkrAccountId, a.underlyingKey), a]),
    ),
  };
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Eine Strategie mit Dokumentation; null, wenn sie dem Nutzer nicht gehört. */
export async function loadStrategy(userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [row] = await db
    .select()
    .from(schema.strategy)
    .where(and(eq(schema.strategy.id, id), eq(schema.strategy.userId, userId)));
  return row ?? null;
}
