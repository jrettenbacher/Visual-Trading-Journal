"use server";

import { isDisplayCurrency } from "@vtj/core";
import { schema } from "@vtj/db";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { ALL_ACCOUNTS, ALL_CURRENCY_COOKIE, getSelection, VIEW_COOKIE } from "@/lib/portfolio";
import { enqueueFlexSync } from "@/lib/queue";
import { requireUser } from "@/lib/session";

const COOKIE = {
  httpOnly: true,
  sameSite: "lax",
  secure: true,
  path: "/",
  maxAge: 31_536_000,
} as const;

/** Depot-Umschalter in der Kopfzeile. */
export async function selectView(key: string): Promise<void> {
  const session = await requireUser();
  if (key !== ALL_ACCOUNTS) {
    const [own] = await db
      .select({ id: schema.brokerAccount.id })
      .from(schema.brokerAccount)
      .where(
        and(eq(schema.brokerAccount.id, key), eq(schema.brokerAccount.userId, session.user.id)),
      );
    if (!own) return;
  }
  (await cookies()).set(VIEW_COOKIE, key, COOKIE);
  revalidatePath("/", "layout");
}

/** Anzeigewährung: je Depot gespeichert, für "Alle Depots" im Cookie. */
export async function selectCurrency(currency: string): Promise<void> {
  const session = await requireUser();
  if (!isDisplayCurrency(currency)) return;
  const selection = await getSelection(session.user.id);
  if (selection.key === ALL_ACCOUNTS) {
    (await cookies()).set(ALL_CURRENCY_COOKIE, currency, COOKIE);
  } else if (selection.key) {
    await db
      .update(schema.brokerAccount)
      .set({ displayCurrency: currency })
      .where(
        and(
          eq(schema.brokerAccount.id, selection.key),
          eq(schema.brokerAccount.userId, session.user.id),
        ),
      );
  }
  revalidatePath("/", "layout");
}

const MANUAL_SYNC_MIN_GAP_MS = 10 * 60_000;

/** Knopf "Aktualisieren": plant einen Import für die Verbindungen der Ansicht. */
export async function refreshView(): Promise<string> {
  const session = await requireUser();
  const selection = await getSelection(session.user.id);
  const ids = [
    ...new Set(selection.accounts.map((a) => a.flexConnectionId).filter((c) => c != null)),
  ];
  if (ids.length === 0) return "Keine Verbindung für dieses Depot.";
  const conns = await db
    .select({ id: schema.flexConnection.id, lastAttemptAt: schema.flexConnection.lastAttemptAt })
    .from(schema.flexConnection)
    .where(
      and(
        inArray(schema.flexConnection.id, ids),
        eq(schema.flexConnection.userId, session.user.id),
      ),
    );
  let queued = 0;
  for (const c of conns) {
    if (c.lastAttemptAt && Date.now() - c.lastAttemptAt.getTime() < MANUAL_SYNC_MIN_GAP_MS)
      continue;
    if (await enqueueFlexSync({ connectionId: c.id, mode: "daily", trigger: "user" })) queued++;
  }
  return queued > 0
    ? "Import ist geplant und startet innerhalb von 10 Minuten."
    : "Ein Import läuft bereits oder ist keine 10 Minuten her.";
}
