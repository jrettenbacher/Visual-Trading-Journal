import { schema } from "@vtj/db";
import { addDays, planBlocks, todayInBerlin } from "@vtj/flex";
import { asc, count as countRows, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import {
  DeleteConnectionForm,
  EditConnectionForm,
  LotMethodSelect,
  NewConnectionForm,
  ReplaceTokenForm,
  SyncButtons,
} from "./forms";

export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});
const date = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeZone: "UTC" });
const formatIsoDate = (d: string | null) => (d ? date.format(new Date(`${d}T00:00:00Z`)) : "–");

const count = new Intl.NumberFormat("de-DE");
const fmtCount = (n: number) => count.format(n);

/** Zeilen je Lauf (neu/aktualisiert/bekannt); ältere Läufe haben sie noch nicht. */
function runRows(
  stats: Record<string, unknown> | null,
): { new: number; updated: number; known: number } | null {
  const rows = stats?.rows as { new?: unknown; updated?: unknown; known?: unknown } | undefined;
  if (!rows || typeof rows.new !== "number") return null;
  return {
    new: rows.new,
    updated: Number(rows.updated ?? 0),
    known: Number(rows.known ?? 0),
  };
}

const LOT_METHOD_HINT =
  "Welche Kaufpakete beim Verkauf zuerst abgehen. FIFO (First-In, First-Out) bildet die steuerliche Sicht ab und entspricht IBKR. LOFO (Lowest-In, First-Out) verkauft die günstigsten Pakete zuerst, bei Short-Optionen die mit der niedrigsten Prämie; passend für Trader, die mit Durchschnittspreisen arbeiten. Wirkt auf Realisiert, Einstand und investiertes Kapital; der Abgleich mit IBKR bleibt FIFO.";

const STATUS: Record<string, { label: string; className: string }> = {
  new: { label: "Neu", className: "bg-border text-ink" },
  ok: { label: "Verbunden", className: "bg-gain/20 text-gain" },
  error: { label: "Fehler", className: "bg-loss/20 text-loss" },
};

const KIND: Record<string, string> = { single: "Einzelkonto", master: "Master", sub: "Unterkonto" };

export default async function ConnectionsPage() {
  const session = await requireUser();
  const connections = await db
    .select()
    .from(schema.flexConnection)
    .where(eq(schema.flexConnection.userId, session.user.id))
    .orderBy(asc(schema.flexConnection.label));
  const ids = connections.map((c) => c.id);
  const accounts = ids.length
    ? await db
        .select()
        .from(schema.brokerAccount)
        .where(inArray(schema.brokerAccount.flexConnectionId, ids))
        .orderBy(asc(schema.brokerAccount.kind), asc(schema.brokerAccount.name))
    : [];
  const runs = ids.length
    ? await db
        .select()
        .from(schema.importRun)
        .where(inArray(schema.importRun.connectionId, ids))
        .orderBy(desc(schema.importRun.startedAt))
        .limit(200)
    : [];
  // Vorläufige Trades aus Handelsbestätigungen, die die Tagesabrechnung noch nicht abdeckt.
  const accountIds = accounts.map((a) => a.id);
  const pendingConfirms = new Map(
    (accountIds.length
      ? await db
          .select({ accountId: schema.tradeConfirm.accountId, n: countRows() })
          .from(schema.tradeConfirm)
          .where(inArray(schema.tradeConfirm.accountId, accountIds))
          .groupBy(schema.tradeConfirm.accountId)
      : []
    ).map((r) => [r.accountId, Number(r.n)]),
  );
  const yesterday = addDays(todayInBerlin(), -1);
  const now = Date.now();

  return (
    <div className="space-y-6">
      <h1 className="font-display text-base font-semibold">IBKR-Verbindungen</h1>

      {connections.length === 0 ? (
        <p className="text-sm text-muted">
          Noch keine Verbindung. Lege unten eine Flex-Verbindung an; die Depots werden beim ersten
          Import automatisch erkannt.
        </p>
      ) : null}

      {connections.map((c) => {
        const status = STATUS[c.status] ?? (STATUS.new as { label: string; className: string });
        const own = accounts.filter((a) => a.flexConnectionId === c.id);
        const connRuns = runs.filter((r) => r.connectionId === c.id);
        const done = new Set(
          connRuns
            .filter((r) => r.status === "success" || r.status === "duplicate")
            .map((r) => `${r.fromDate}|${r.toDate}`),
        );
        const opened = own
          .map((a) => a.openedOn)
          .filter((d): d is string => !!d)
          .sort()[0];
        const start = c.historyStart ?? opened ?? null;
        const blocks = start ? planBlocks(start, yesterday) : [];
        const blocksDone = blocks.filter((b) => done.has(`${b.from}|${b.to}`)).length;
        const lastRows = runRows(connRuns.find((r) => r.status === "success")?.stats ?? null);
        const expiresInDays = c.tokenExpiresAt
          ? Math.floor((c.tokenExpiresAt.getTime() - now) / 86_400_000)
          : null;

        return (
          <section key={c.id} className="space-y-4 rounded border border-border bg-panel p-4">
            <header className="flex flex-wrap items-center gap-3">
              <h2 className="font-display font-semibold">{c.label}</h2>
              <span className={`rounded px-2 py-0.5 text-xs ${status.className}`}>
                {status.label}
              </span>
              <span className="text-xs text-muted">
                {c.kind === "master" ? `Master ${c.masterAccountId}` : "Einzelkonto"} · Query{" "}
                {c.queryIds.activity ?? "–"}
                {c.queryIds.tradeConfirm
                  ? ` · Handelsbestätigungen ${c.queryIds.tradeConfirm}`
                  : ""}
              </span>
              <div className="sm:ml-auto">
                <SyncButtons connectionId={c.id} historyComplete={c.backfillCompletedAt != null} />
              </div>
            </header>

            {c.queryIds.tradeConfirm && c.lastConfirmError ? (
              <p className="rounded border border-warning/40 bg-warning/10 p-2 text-sm text-warning">
                Handelsbestätigungen: {c.lastConfirmError}
              </p>
            ) : null}
            {c.lastError ? (
              <p className="rounded border border-loss/40 bg-loss/10 p-2 text-sm text-loss">
                {c.lastError}
              </p>
            ) : null}
            {expiresInDays !== null && expiresInDays <= 14 ? (
              <p className="rounded border border-warning/40 bg-warning/10 p-2 text-sm text-warning">
                {expiresInDays < 0
                  ? "Der Flex-Token ist abgelaufen."
                  : `Der Flex-Token läuft in ${expiresInDays} Tagen ab.`}{" "}
                Im Client Portal einen neuen erzeugen und unten ersetzen.
              </p>
            ) : null}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
              <dt className="text-muted">Letzter Import</dt>
              <dd data-testid="last-import">
                {c.lastSyncAt ? dateTime.format(c.lastSyncAt) : "–"}
                {c.lastSyncAt && lastRows ? (
                  <span className="ml-1 text-muted">
                    ({fmtCount(lastRows.new)} neu, {fmtCount(lastRows.updated)} aktualisiert)
                  </span>
                ) : null}
              </dd>
              <dt className="text-muted">Historie</dt>
              <dd data-testid="backfill-progress">
                {c.backfillCompletedAt
                  ? `vollständig seit ${formatIsoDate(start)}`
                  : blocks.length
                    ? `${blocksDone} von ${blocks.length} Jahresblöcken geladen`
                    : "wird beim ersten Import ermittelt"}
              </dd>
              {c.queryIds.tradeConfirm ? (
                <>
                  <dt className="text-muted">Handelsbestätigungen</dt>
                  <dd data-testid="last-confirm">
                    {c.lastConfirmAt ? dateTime.format(c.lastConfirmAt) : "noch nicht abgerufen"}
                    {c.lastConfirmAt ? (
                      <span className="ml-1 text-muted">
                        ({fmtCount(own.reduce((n, a) => n + (pendingConfirms.get(a.id) ?? 0), 0))}{" "}
                        vorläufig)
                      </span>
                    ) : null}
                  </dd>
                </>
              ) : null}
              <dt className="text-muted">Token gültig bis</dt>
              <dd>{c.tokenExpiresAt ? date.format(c.tokenExpiresAt) : "–"}</dd>
            </dl>

            {own.length ? (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-sm [&_td]:pr-4 [&_th]:pr-4">
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th className="py-1 font-normal">Depot</th>
                      <th className="py-1 font-normal">Konto</th>
                      <th className="py-1 font-normal">Art</th>
                      <th className="py-1 font-normal">Basiswährung</th>
                      <th className="py-1 font-normal">Eröffnet</th>
                      <th className="py-1 font-normal" title={LOT_METHOD_HINT}>
                        Lot-Methode
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {own.map((a) => (
                      <tr key={a.id} className="border-t border-border">
                        <td className="py-1">{a.name}</td>
                        <td className="py-1">{a.ibkrAccountId}</td>
                        <td className="py-1">{KIND[a.kind]}</td>
                        <td className="py-1">{a.baseCurrency}</td>
                        <td className="py-1">{formatIsoDate(a.openedOn)}</td>
                        <td className="py-1">
                          <LotMethodSelect
                            accountId={a.id}
                            accountName={a.name}
                            value={a.lotMethod}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {connRuns.length ? (
              <details className="text-sm" open={connRuns[0]?.status === "failed"}>
                <summary className="cursor-pointer text-muted hover:text-ink">
                  Letzte Abrufe
                </summary>
                <div className="overflow-x-auto">
                  <table className="mt-2 w-full text-xs" data-testid="import-runs">
                    <thead className="text-left text-muted">
                      <tr>
                        <th className="py-1 font-normal">Gestartet</th>
                        <th className="py-1 font-normal">Art</th>
                        <th className="py-1 font-normal">Zeitraum</th>
                        <th className="py-1 font-normal">Ergebnis</th>
                        <th
                          className="py-1 text-right font-normal"
                          title="Zeilen, die es vorher noch nicht gab"
                        >
                          neu
                        </th>
                        <th
                          className="py-1 text-right font-normal"
                          title="Zeilen, die IBKR seit dem letzten Abruf geändert hat"
                        >
                          aktualisiert
                        </th>
                        <th
                          className="py-1 text-right font-normal"
                          title="Zeilen, die schon unverändert vorhanden waren"
                        >
                          bekannt
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {connRuns.slice(0, 15).map((r) => {
                        const rows = runRows(r.stats);
                        return (
                          <tr key={r.id} className="border-t border-border">
                            <td className="py-1">{dateTime.format(r.startedAt)}</td>
                            <td className="py-1">
                              {r.mode === "backfill" ? "Historie" : "Täglich"}
                            </td>
                            <td className="py-1">
                              {formatIsoDate(r.fromDate)} – {formatIsoDate(r.toDate)}
                            </td>
                            <td className={`py-1 ${r.status === "failed" ? "text-loss" : ""}`}>
                              {r.status === "success"
                                ? "importiert"
                                : r.status === "duplicate"
                                  ? "Datei schon bekannt"
                                  : r.status === "running"
                                    ? "läuft"
                                    : `fehlerhaft: ${r.errorMessage ?? r.errorCode ?? ""}`}
                            </td>
                            <td className="py-1 text-right">{rows ? fmtCount(rows.new) : "–"}</td>
                            <td className="py-1 text-right">
                              {rows ? fmtCount(rows.updated) : "–"}
                            </td>
                            <td className="py-1 text-right">{rows ? fmtCount(rows.known) : "–"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}

            <EditConnectionForm
              open={c.lastErrorCode === "history-start"}
              connection={{
                id: c.id,
                label: c.label,
                queryId: c.queryIds.activity ?? "",
                confirmQueryId: c.queryIds.tradeConfirm ?? "",
                historyStart: c.historyStart,
                tokenExpiresAt: c.tokenExpiresAt?.toISOString().slice(0, 10) ?? null,
              }}
            />
            <ReplaceTokenForm connectionId={c.id} />
            <DeleteConnectionForm connectionId={c.id} />
          </section>
        );
      })}

      <section className="space-y-4 rounded border border-border bg-panel p-4">
        <h2 className="font-display font-semibold">Neue Verbindung</h2>
        <p className="text-sm text-muted">
          Je IBKR-Login eine Activity Flex Query (XML, Datumsformat yyyyMMdd) mit den Abschnitten
          Account Information, Net Asset Value, Change in NAV, Open Positions, Trades (Executions
          und Closed Lots), Option Exercises/Assignments/Expirations, Cash Transactions, Corporate
          Actions, Transfers, Financial Instrument Information und Conversion Rates. Bei einem
          Master-Konto alle Unterkonten in der Query auswählen.
        </p>
        <NewConnectionForm />
      </section>
    </div>
  );
}
