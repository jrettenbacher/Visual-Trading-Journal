"use server";

import { schema } from "@vtj/db";
import { and, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { parseGridInput } from "@/lib/grid-input";
import { cleanText, LIMITS } from "@/lib/journal";
import { requireUser } from "@/lib/session";
import { loadStrategy } from "@/lib/strategies-db";
import { parseSince, parseStrategyInput } from "@/lib/strategy-input";
import type { SaveResult } from "../journal-actions";

export interface StrategyFormState {
  ok?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
}

/** Legt eine Strategie an (ohne `id`) oder ändert sie. */
export async function saveStrategy(
  _prev: StrategyFormState,
  form: FormData,
): Promise<StrategyFormState> {
  const session = await requireUser();
  const userId = session.user.id;
  const { input, errors } = parseStrategyInput(form);
  if (Object.keys(errors).length) {
    return { error: "Bitte die markierten Felder prüfen.", fieldErrors: errors };
  }
  const id = String(form.get("id") ?? "");
  const current = id ? await loadStrategy(userId, id) : null;
  if (id && !current) return { error: "Strategie nicht gefunden." };

  const [taken] = await db
    .select({ id: schema.strategy.id })
    .from(schema.strategy)
    .where(
      and(
        eq(schema.strategy.userId, userId),
        sql`lower(${schema.strategy.name}) = lower(${input.name})`,
        current ? ne(schema.strategy.id, current.id) : undefined,
      ),
    );
  if (taken) {
    return {
      error: "Bitte die markierten Felder prüfen.",
      fieldErrors: { name: "Eine Strategie mit diesem Namen gibt es schon." },
    };
  }
  if (current) {
    await db
      .update(schema.strategy)
      .set(input)
      .where(and(eq(schema.strategy.id, current.id), eq(schema.strategy.userId, userId)));
    revalidatePath("/", "layout");
    return { ok: "Gespeichert." };
  }
  const [row] = await db
    .insert(schema.strategy)
    .values({ userId, ...input })
    .returning({ id: schema.strategy.id });
  if (!row) return { error: "Strategie konnte nicht gespeichert werden." };
  revalidatePath("/", "layout");
  redirect(`/strategien/${row.id}`);
}

/** Löscht eine Strategie samt Zuordnungen; Trades und Depots bleiben unberührt. */
export async function deleteStrategy(
  _prev: StrategyFormState,
  form: FormData,
): Promise<StrategyFormState> {
  const session = await requireUser();
  const strategy = await loadStrategy(session.user.id, String(form.get("id") ?? ""));
  if (!strategy) return { error: "Strategie nicht gefunden." };
  if (form.get("confirm") !== "on") return { error: "Bitte das Löschen bestätigen." };
  await db
    .delete(schema.strategy)
    .where(and(eq(schema.strategy.id, strategy.id), eq(schema.strategy.userId, session.user.id)));
  revalidatePath("/", "layout");
  redirect("/strategien");
}

/**
 * Ordnet einem Basiswert in einem Depot eine Strategie zu; `strategyId: null`
 * hebt die Zuordnung auf. `since` fehlt = unverändert, bei Wechsel der
 * Strategie beginnt sie ohne Datum.
 */
export async function assignStrategy(input: {
  ibkrAccountId: string;
  underlyingKey: string;
  symbol: string;
  strategyId: string | null;
  since?: string | null;
}): Promise<SaveResult> {
  const session = await requireUser();
  const userId = session.user.id;
  const underlyingKey = cleanText(input.underlyingKey, LIMITS.key);
  const symbol = cleanText(input.symbol, 60);
  if (!underlyingKey || !symbol || typeof input.ibkrAccountId !== "string") {
    return { ok: false, error: "Ungültig." };
  }
  const [account] = await db
    .select({ id: schema.brokerAccount.id })
    .from(schema.brokerAccount)
    .where(
      and(
        eq(schema.brokerAccount.userId, userId),
        eq(schema.brokerAccount.ibkrAccountId, input.ibkrAccountId),
      ),
    );
  if (!account) return { ok: false, error: "Depot nicht gefunden." };
  const table = schema.strategyAssignment;
  const where = and(eq(table.accountId, account.id), eq(table.underlyingKey, underlyingKey));
  if (input.strategyId === null) {
    await db.delete(table).where(where);
  } else {
    const strategy = await loadStrategy(userId, String(input.strategyId));
    if (!strategy) return { ok: false, error: "Strategie nicht gefunden." };
    if (input.since && !parseSince(input.since)) return { ok: false, error: "Ungültiges Datum." };
    const [old] = await db.select().from(table).where(where);
    const since =
      input.since !== undefined
        ? parseSince(input.since)
        : old?.strategyId === strategy.id
          ? old.since
          : null;
    const set = { strategyId: strategy.id, symbol, since };
    await db
      .insert(table)
      .values({ accountId: account.id, underlyingKey, ...set })
      .onConflictDoUpdate({ target: [table.accountId, table.underlyingKey], set });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Speichert einen Grid-Plan (gleicher Beginn = ändern, neuer Beginn = weiterer
 * Plan) oder entfernt ihn mit `intent=remove`.
 */
export async function saveGrid(
  _prev: StrategyFormState,
  form: FormData,
): Promise<StrategyFormState> {
  const session = await requireUser();
  const userId = session.user.id;
  const strategy = await loadStrategy(userId, String(form.get("strategyId") ?? ""));
  if (!strategy) return { error: "Strategie nicht gefunden." };
  const underlyingKey = cleanText(String(form.get("underlyingKey") ?? ""), LIMITS.key);
  const [account] = await db
    .select({ id: schema.brokerAccount.id })
    .from(schema.brokerAccount)
    .where(
      and(
        eq(schema.brokerAccount.userId, userId),
        eq(schema.brokerAccount.ibkrAccountId, String(form.get("ibkrAccountId") ?? "")),
      ),
    );
  if (!account || !underlyingKey) return { error: "Depot nicht gefunden." };
  const table = schema.strategyGrid;
  const key = { strategyId: strategy.id, accountId: account.id, underlyingKey };
  if (form.get("intent") === "remove") {
    const startedOn = parseSince(form.get("startedOn"));
    if (!startedOn) return { error: "Plan nicht gefunden." };
    await db
      .delete(table)
      .where(
        and(
          eq(table.strategyId, key.strategyId),
          eq(table.accountId, key.accountId),
          eq(table.underlyingKey, underlyingKey),
          eq(table.startedOn, startedOn),
        ),
      );
    revalidatePath("/strategien", "layout");
    return { ok: "Plan entfernt." };
  }
  const values = parseGridInput(form);
  if (typeof values === "string") return { error: values };
  const { startedOn, ...set } = values;
  await db
    .insert(table)
    .values({ ...key, startedOn, ...set })
    .onConflictDoUpdate({
      target: [table.strategyId, table.accountId, table.underlyingKey, table.startedOn],
      set,
    });
  revalidatePath("/strategien", "layout");
  return { ok: "Plan gespeichert." };
}
