import { Decimal } from "@vtj/core";
import { schema } from "@vtj/db";
import { and, asc, eq } from "drizzle-orm";
import { cache as requestCache } from "react";
import { db } from "./db";
import type { GridPlan } from "./grid-check";
import { assignmentKey, gridKey, type StrategyBook } from "./strategies";

/** Strategien und Zuordnungen eines Nutzers, je Anfrage einmal geladen. */
export const loadStrategies = requestCache(async (userId: string): Promise<StrategyBook> => {
  const [strategies, assignments, gridRows] = await Promise.all([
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
    db
      .select({ grid: schema.strategyGrid, ibkrAccountId: schema.brokerAccount.ibkrAccountId })
      .from(schema.strategyGrid)
      .innerJoin(schema.brokerAccount, eq(schema.brokerAccount.id, schema.strategyGrid.accountId))
      .where(eq(schema.brokerAccount.userId, userId))
      .orderBy(asc(schema.strategyGrid.startedOn)),
  ]);
  const grids = new Map<string, GridPlan[]>();
  for (const { grid: g, ibkrAccountId } of gridRows) {
    const key = gridKey(g.strategyId, ibkrAccountId, g.underlyingKey);
    const list = grids.get(key) ?? [];
    list.push({
      startedOn: g.startedOn,
      initial: new Decimal(g.initial),
      step: new Decimal(g.step),
      levels: g.levels,
      contractsPerLevel: g.contractsPerLevel,
      note: g.note,
    });
    grids.set(key, list);
  }
  return {
    strategies,
    assignments: new Map(
      assignments.map((a) => [assignmentKey(a.ibkrAccountId, a.underlyingKey), a]),
    ),
    grids,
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
