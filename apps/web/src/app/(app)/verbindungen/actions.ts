"use server";

import { schema } from "@vtj/db";
import { encryptToken, type FlexSyncMode, tokenKeyFromEnv } from "@vtj/flex";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { parseConnectionInput } from "@/lib/flex-connection-input";
import { enqueueFlexSync } from "@/lib/queue";
import { requireUser } from "@/lib/session";

export interface ActionState {
  ok?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
  /** Eingaben ohne Token, damit das Formular nach einem Fehler nicht leer ist. */
  values?: Record<string, string>;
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
      queryIds: { activity: input.queryId },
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
