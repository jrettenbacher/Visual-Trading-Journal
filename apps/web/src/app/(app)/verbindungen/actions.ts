"use server";

import { LOT_METHODS, type LotMethod } from "@vtj/core";
import { schema } from "@vtj/db";
import { encryptToken, type FlexSyncMode, tokenKeyFromEnv } from "@vtj/flex";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { parseConnectionEdit, parseConnectionInput } from "@/lib/flex-connection-input";
import { enqueueFlexSync } from "@/lib/queue";
import { requireUser } from "@/lib/session";

export interface ActionState {
  ok?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
  /** Eingaben ohne Token, damit das Formular nach einem Fehler nicht leer ist. */
  values?: Record<string, string>;
}

/** Query-IDs je Zweck; ohne Handelsbestätigungs-Query entfällt der Eintrag. */
function queryIdsOf(
  current: Record<string, string>,
  input: { queryId: string; confirmQueryId: string | null },
): Record<string, string> {
  const { tradeConfirm: _, ...rest } = current;
  return {
    ...rest,
    activity: input.queryId,
    ...(input.confirmQueryId ? { tradeConfirm: input.confirmQueryId } : {}),
  };
}

/** Legt eine Flex-Verbindung an und startet das Laden der Historie. */
export async function createConnection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = parseConnectionInput(form);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fieldErrors[key] ??= issue.message;
    }
    const values: Record<string, string> = {};
    for (const key of [
      "label",
      "kind",
      "queryId",
      "confirmQueryId",
      "masterAccountId",
      "historyStart",
      "tokenExpiresAt",
    ]) {
      const v = form.get(key);
      if (typeof v === "string") values[key] = v;
    }
    return { error: "Bitte die markierten Felder prüfen.", fieldErrors, values };
  }
  const input = parsed.data;

  const [conn] = await db
    .insert(schema.flexConnection)
    .values({
      userId: session.user.id,
      label: input.label,
      kind: input.kind,
      tokenCiphertext: encryptToken(input.token, tokenKeyFromEnv()),
      queryIds: queryIdsOf({}, input),
      masterAccountId: input.masterAccountId,
      historyStart: input.historyStart,
      tokenExpiresAt: input.tokenExpiresAt ? new Date(`${input.tokenExpiresAt}T00:00:00Z`) : null,
    })
    .returning({ id: schema.flexConnection.id });
  if (!conn) return { error: "Verbindung konnte nicht gespeichert werden." };

  await db.insert(schema.auditLog).values({
    userId: session.user.id,
    action: "flex.connection.created",
    detail: { connectionId: conn.id, kind: input.kind },
  });
  await enqueueFlexSync({ connectionId: conn.id, mode: "backfill", trigger: "user" });
  revalidatePath("/verbindungen");
  return { ok: "Verbindung gespeichert. Die Historie wird im Hintergrund geladen." };
}

/** Ersetzt den Token einer Verbindung, z. B. nach Ablauf. */
export async function replaceToken(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = String(form.get("connectionId") ?? "");
  const token = String(form.get("token") ?? "").trim();
  const expires = String(form.get("tokenExpiresAt") ?? "");
  if (!/^[A-Za-z0-9]{10,64}$/.test(token))
    return { error: "Der Token besteht aus 10 bis 64 Ziffern oder Buchstaben." };
  const updated = await db
    .update(schema.flexConnection)
    .set({
      tokenCiphertext: encryptToken(token, tokenKeyFromEnv()),
      tokenExpiresAt: /^\d{4}-\d{2}-\d{2}$/.test(expires) ? new Date(`${expires}T00:00:00Z`) : null,
      status: "new",
      lastError: null,
      lastErrorCode: null,
    })
    .where(and(eq(schema.flexConnection.id, id), eq(schema.flexConnection.userId, session.user.id)))
    .returning({ id: schema.flexConnection.id });
  if (updated.length === 0) return { error: "Verbindung nicht gefunden." };
  await db.insert(schema.auditLog).values({
    userId: session.user.id,
    action: "flex.token.replaced",
    detail: { connectionId: id },
  });
  await enqueueFlexSync({ connectionId: id, mode: "daily", trigger: "user" });
  revalidatePath("/verbindungen");
  return { ok: "Token ersetzt, Import ist geplant." };
}

const MANUAL_SYNC_MIN_GAP_MS = 10 * 60_000;

/** Knopf "Aktualisieren" bzw. "Historie laden"; höchstens ein manueller Lauf je 10 Minuten. */
export async function requestSync(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = String(form.get("connectionId") ?? "");
  const mode: FlexSyncMode = form.get("mode") === "backfill" ? "backfill" : "daily";
  const [conn] = await db
    .select({ id: schema.flexConnection.id, lastAttemptAt: schema.flexConnection.lastAttemptAt })
    .from(schema.flexConnection)
    .where(
      and(eq(schema.flexConnection.id, id), eq(schema.flexConnection.userId, session.user.id)),
    );
  if (!conn) return { error: "Verbindung nicht gefunden." };
  if (conn.lastAttemptAt && Date.now() - conn.lastAttemptAt.getTime() < MANUAL_SYNC_MIN_GAP_MS) {
    return { error: "Der letzte Abruf ist keine 10 Minuten her. Bitte etwas warten." };
  }
  const queued = await enqueueFlexSync({ connectionId: id, mode, trigger: "user" });
  revalidatePath("/verbindungen");
  return queued
    ? { ok: "Import ist geplant und startet innerhalb von 10 Minuten." }
    : { ok: "Für diese Verbindung wartet bereits ein Import." };
}

/**
 * Ändert Name, Query-ID, Beginn der Historie und Token-Ablauf. Ändert sich der
 * Beginn der Historie, wird der Backfill neu geplant (fertige Blöcke bleiben).
 */
export async function updateConnection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = String(form.get("connectionId") ?? "");
  const parsed = parseConnectionEdit(form);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues)
      fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { error: "Bitte die markierten Felder prüfen.", fieldErrors };
  }
  const input = parsed.data;
  const [current] = await db
    .select()
    .from(schema.flexConnection)
    .where(
      and(eq(schema.flexConnection.id, id), eq(schema.flexConnection.userId, session.user.id)),
    );
  if (!current) return { error: "Verbindung nicht gefunden." };

  const historyChanged = current.historyStart !== input.historyStart;
  const queryChanged = current.queryIds.activity !== input.queryId;
  const confirmChanged = (current.queryIds.tradeConfirm ?? null) !== input.confirmQueryId;
  await db
    .update(schema.flexConnection)
    .set({
      label: input.label,
      queryIds: queryIdsOf(current.queryIds, input),
      historyStart: input.historyStart,
      tokenExpiresAt: input.tokenExpiresAt ? new Date(`${input.tokenExpiresAt}T00:00:00Z`) : null,
      ...(historyChanged || queryChanged
        ? {
            backfillCompletedAt: null,
            status: "new" as const,
            lastError: null,
            lastErrorCode: null,
          }
        : {}),
    })
    .where(eq(schema.flexConnection.id, id));
  await db.insert(schema.auditLog).values({
    userId: session.user.id,
    action: "flex.connection.updated",
    detail: { connectionId: id, historyChanged, queryChanged, confirmChanged },
  });
  if (historyChanged || queryChanged) {
    await enqueueFlexSync({ connectionId: id, mode: "backfill", trigger: "user" });
  } else if (confirmChanged && input.confirmQueryId) {
    await enqueueFlexSync({ connectionId: id, mode: "confirms", trigger: "user" });
  }
  revalidatePath("/verbindungen");
  return {
    ok:
      historyChanged || queryChanged
        ? "Gespeichert. Die Historie wird im Hintergrund nachgeladen."
        : "Gespeichert.",
  };
}

/**
 * Löscht eine Verbindung samt Token. Ohne Häkchen bleiben Depots und
 * importierte Daten erhalten und werden von einer neuen Verbindung mit
 * denselben Konten wieder übernommen; mit Häkchen wird alles gelöscht.
 */
export async function deleteConnection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireUser();
  const id = String(form.get("connectionId") ?? "");
  if (form.get("confirm") !== "on") return { error: "Bitte das Löschen bestätigen." };
  const withData = form.get("withData") === "on";
  const owned = and(
    eq(schema.flexConnection.id, id),
    eq(schema.flexConnection.userId, session.user.id),
  );
  const [conn] = await db
    .select({ id: schema.flexConnection.id })
    .from(schema.flexConnection)
    .where(owned);
  if (!conn) return { error: "Verbindung nicht gefunden." };

  await db.transaction(async (tx) => {
    if (withData) {
      // Unterkonten zuerst, weil sie auf das Master-Konto zeigen.
      const accounts = await tx
        .select({ id: schema.brokerAccount.id, kind: schema.brokerAccount.kind })
        .from(schema.brokerAccount)
        .where(eq(schema.brokerAccount.flexConnectionId, id));
      const order = [...accounts].sort(
        (a, b) => (a.kind === "master" ? 1 : 0) - (b.kind === "master" ? 1 : 0),
      );
      for (const a of order)
        await tx.delete(schema.brokerAccount).where(eq(schema.brokerAccount.id, a.id));
      await tx.delete(schema.rawStatement).where(eq(schema.rawStatement.connectionId, id));
    }
    await tx.delete(schema.flexConnection).where(owned);
    await tx.insert(schema.auditLog).values({
      userId: session.user.id,
      action: "flex.connection.deleted",
      detail: { connectionId: id, withData },
    });
  });
  revalidatePath("/verbindungen");
  revalidatePath("/", "layout");
  return {
    ok: withData
      ? "Verbindung und Daten gelöscht."
      : "Verbindung gelöscht, Daten bleiben erhalten.",
  };
}

/**
 * Lot-Methode je Depot (FIFO oder LOFO). Löscht die Abgleich-Zeile, damit der
 * Worker Lots und Kampagnen des Depots beim nächsten Lauf neu rechnet.
 */
export async function setLotMethod(accountId: string, method: string): Promise<void> {
  const session = await requireUser();
  if (!isLotMethod(method)) return;
  const [account] = await db
    .update(schema.brokerAccount)
    .set({ lotMethod: method })
    .where(
      and(eq(schema.brokerAccount.id, accountId), eq(schema.brokerAccount.userId, session.user.id)),
    )
    .returning({ id: schema.brokerAccount.id });
  if (!account) return;
  await db.delete(schema.accountCheck).where(eq(schema.accountCheck.accountId, account.id));
  revalidatePath("/", "layout");
}

function isLotMethod(v: string): v is LotMethod {
  return (LOT_METHODS as readonly string[]).includes(v);
}
