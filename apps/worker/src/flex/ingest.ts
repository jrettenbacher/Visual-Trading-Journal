import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { type Database, schema } from "@vtj/db";
import { type DateRange, type FlexReport, type FlexStatement, parseFlexXml } from "@vtj/flex";
import { and, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

/**
 * Übernimmt eine abgerufene Flex-XML-Datei:
 * 1. roh und komprimiert speichern (SHA-256 als Schlüssel),
 * 2. ist dieselbe Datei schon erfolgreich importiert, endet der Lauf hier,
 * 3. parsen und prüfen,
 * 4. in einer Transaktion Depots anlegen und alle Zeilen per Upsert über
 *    IBKR-Schlüssel übernehmen. Derselbe Zeitraum darf beliebig oft neu
 *    geladen werden, ohne Dubletten.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Tx;
type Connection = typeof schema.flexConnection.$inferSelect;

export interface IngestInput {
  connection: Connection;
  xml: string;
  range: DateRange;
  mode: "daily" | "backfill";
  referenceCode?: string;
}

export interface IngestResult {
  runId: string;
  status: "success" | "duplicate";
  accounts: string[];
  counts: Record<string, number>;
  /** Faktenzeilen dieses Laufs: neu angelegt, geändert oder schon unverändert vorhanden. */
  rows: RowTally;
}

export interface RowTally {
  new: number;
  updated: number;
  known: number;
}

const emptyTally = (): RowTally => ({ new: 0, updated: 0, known: 0 });

export class IngestError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "IngestError";
  }
}

const CHUNK = 500;

export async function ingestStatement(db: Database, input: IngestInput): Promise<IngestResult> {
  const sha256 = createHash("sha256").update(input.xml).digest("hex");

  const [run] = await db
    .insert(schema.importRun)
    .values({
      connectionId: input.connection.id,
      mode: input.mode,
      fromDate: input.range.from,
      toDate: input.range.to,
    })
    .returning({ id: schema.importRun.id });
  const runId = (run as { id: string }).id;

  try {
    // 1. Roh sichern (nie verändern; gleiche Datei nur einmal).
    await db
      .insert(schema.rawStatement)
      .values({
        connectionId: input.connection.id,
        sha256,
        fromDate: input.range.from,
        toDate: input.range.to,
        referenceCode: input.referenceCode ?? null,
        xmlGzip: gzipSync(Buffer.from(input.xml, "utf8")),
        sizeBytes: Buffer.byteLength(input.xml, "utf8"),
      })
      .onConflictDoNothing({ target: schema.rawStatement.sha256 });
    const [raw] = await db
      .select({ id: schema.rawStatement.id })
      .from(schema.rawStatement)
      .where(eq(schema.rawStatement.sha256, sha256));
    const rawId = (raw as { id: string }).id;

    // 2. Schon importiert?
    const [done] = await db
      .select({ id: schema.importRun.id })
      .from(schema.importRun)
      .where(
        and(eq(schema.importRun.rawStatementId, rawId), eq(schema.importRun.status, "success")),
      )
      .limit(1);
    if (done) {
      await finishRun(db, runId, { status: "duplicate", rawStatementId: rawId, stats: {} });
      return { runId, status: "duplicate", accounts: [], counts: {}, rows: emptyTally() };
    }

    // 3. Parsen.
    let report: FlexReport;
    try {
      report = parseFlexXml(input.xml);
    } catch (err) {
      throw new IngestError((err as Error).message, "parse");
    }

    // 4. Übernehmen.
    const { accounts, counts, rows } = await db.transaction(async (tx) => {
      const accountIds = await resolveAccounts(tx, input.connection, report.statements);
      const counts: Record<string, number> = {};
      const rows = emptyTally();
      const add = (k: string, n: number | RowTally) => {
        const t = typeof n === "number" ? null : n;
        counts[k] = (counts[k] ?? 0) + (t ? t.new + t.updated + t.known : (n as number));
        if (t) {
          rows.new += t.new;
          rows.updated += t.updated;
          rows.known += t.known;
        }
      };

      await upsertInstruments(
        tx,
        report.statements.flatMap((s) => s.instruments),
      );
      for (const stmt of report.statements) {
        const accountId = accountIds.get(stmt.accountId) as string;
        add("trades", await upsertFacts(tx, schema.trade, tradeRows(stmt, accountId, rawId)));
        add(
          "closedLots",
          await upsertFacts(tx, schema.ibkrClosedLot, lotRows(stmt, accountId, rawId)),
        );
        add(
          "optionEvents",
          await upsertFacts(tx, schema.optionEvent, optionRows(stmt, accountId, rawId)),
        );
        add(
          "cashTransactions",
          await upsertFacts(tx, schema.cashTransaction, cashRows(stmt, accountId, rawId)),
        );
        add(
          "corporateActions",
          await upsertFacts(tx, schema.corporateAction, corpRows(stmt, accountId, rawId)),
        );
        add(
          "transfers",
          await upsertFacts(tx, schema.transfer, transferRows(stmt, accountId, rawId)),
        );
        add(
          "positions",
          await upsertFacts(tx, schema.positionSnapshot, positionRows(stmt, accountId, rawId)),
        );
        add("navs", await upsertFacts(tx, schema.navSnapshot, navRows(stmt, accountId, rawId)));
        add(
          "navChanges",
          await upsertFacts(tx, schema.navChange, navChangeRows(stmt, accountId, rawId)),
        );
        add("fxRates", await upsertFxRates(tx, stmt));
      }
      await finishRun(tx, runId, {
        status: "success",
        rawStatementId: rawId,
        stats: {
          counts,
          rows,
          accounts: report.statements.map((s) => s.accountId),
          unknownFields: report.unknownFields,
          skippedElements: report.skippedElements,
        },
      });
      return { accounts: report.statements.map((s) => s.accountId), counts, rows };
    });

    return { runId, status: "success", accounts, counts, rows };
  } catch (err) {
    const code =
      err instanceof IngestError ? err.code : ((err as { code?: string }).code ?? "error");
    await finishRun(db, runId, {
      status: "failed",
      errorCode: String(code),
      errorMessage: (err as Error).message.slice(0, 2_000),
    });
    throw err;
  }
}

export async function finishRun(
  db: Executor,
  runId: string,
  values: Partial<typeof schema.importRun.$inferInsert>,
): Promise<void> {
  await db
    .update(schema.importRun)
    .set({ ...values, finishedAt: new Date() })
    .where(eq(schema.importRun.id, runId));
}

// ---------------------------------------------------------------- Depots

/**
 * Ordnet jedes FlexStatement einem Depot zu und legt neue Depots an.
 * Einzelverbindung: genau ein Depot. Master-Verbindung: Unterkonten werden
 * automatisch angelegt und dem Master zugeordnet.
 */
async function resolveAccounts(
  tx: Tx,
  connection: Connection,
  statements: FlexStatement[],
): Promise<Map<string, string>> {
  const ids = statements.map((s) => s.accountId);
  if (connection.kind === "single" && new Set(ids).size > 1) {
    throw new IngestError(
      `Die Datei enthält ${ids.length} Konten, die Verbindung ist aber als Einzelkonto angelegt`,
      "account",
    );
  }

  const lookup = [...ids, ...(connection.masterAccountId ? [connection.masterAccountId] : [])];
  const existing = await tx
    .select()
    .from(schema.brokerAccount)
    .where(inArray(schema.brokerAccount.ibkrAccountId, lookup));
  const byIbkr = new Map(existing.map((a) => [a.ibkrAccountId, a]));
  for (const a of existing) {
    if (
      a.userId !== connection.userId ||
      (a.flexConnectionId && a.flexConnectionId !== connection.id)
    ) {
      throw new IngestError(
        `Konto ${a.ibkrAccountId} gehört bereits zu einer anderen Flex-Verbindung`,
        "account",
      );
    }
  }

  const baseCurrencyOf = (s: FlexStatement): string => {
    const c = s.accountInfo?.currency ?? s.navs[0]?.currency ?? s.changeInNav?.currency;
    if (!c) {
      throw new IngestError(
        `Basiswährung für ${s.accountId} unbekannt: bitte den Abschnitt "Account Information" in der Flex Query aktivieren`,
        "account",
      );
    }
    return c;
  };

  // Master-Konto zuerst, damit Unterkonten darauf zeigen können.
  let masterId: string | null = null;
  if (connection.kind === "master" && connection.masterAccountId) {
    const masterIbkr = connection.masterAccountId;
    const own = statements.find((s) => s.accountId === masterIbkr);
    const first = own ?? statements[0];
    const found = byIbkr.get(masterIbkr);
    if (found) {
      masterId = found.id;
    } else {
      const [created] = await tx
        .insert(schema.brokerAccount)
        .values({
          userId: connection.userId,
          flexConnectionId: connection.id,
          ibkrAccountId: masterIbkr,
          name: own?.accountInfo?.acctAlias ?? `Master ${masterIbkr}`,
          kind: "master",
          baseCurrency: first ? baseCurrencyOf(first) : "EUR",
          openedOn: own?.accountInfo?.dateOpened ?? null,
        })
        .returning({ id: schema.brokerAccount.id });
      masterId = (created as { id: string }).id;
    }
  }

  const result = new Map<string, string>();
  for (const s of statements) {
    if (s.accountId === connection.masterAccountId && masterId) {
      result.set(s.accountId, masterId);
      continue;
    }
    const found = byIbkr.get(s.accountId);
    if (found) {
      // Eröffnungsdatum nachtragen; Depots einer gelöschten Verbindung übernehmen.
      const patch: Partial<typeof schema.brokerAccount.$inferInsert> = {};
      if (!found.openedOn && s.accountInfo?.dateOpened) patch.openedOn = s.accountInfo.dateOpened;
      if (!found.flexConnectionId) patch.flexConnectionId = connection.id;
      if (Object.keys(patch).length > 0) {
        await tx
          .update(schema.brokerAccount)
          .set(patch)
          .where(eq(schema.brokerAccount.id, found.id));
      }
      result.set(s.accountId, found.id);
      continue;
    }
    const isSub = connection.kind === "master";
    const [created] = await tx
      .insert(schema.brokerAccount)
      .values({
        userId: connection.userId,
        flexConnectionId: connection.id,
        ibkrAccountId: s.accountId,
        name: s.accountInfo?.acctAlias ?? s.accountId,
        kind: isSub ? "sub" : "single",
        parentId: isSub ? masterId : null,
        baseCurrency: baseCurrencyOf(s),
        openedOn: s.accountInfo?.dateOpened ?? null,
      })
      .returning({ id: schema.brokerAccount.id });
    result.set(s.accountId, (created as { id: string }).id);
  }
  return result;
}

// ---------------------------------------------------------------- Upserts

function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
}

function excludedSet(table: PgTable, skip: readonly string[]) {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => !skip.includes(key))
      .map(([key, col]) => [key, sql.raw(`excluded."${col.name}"`)]),
  );
}

interface FactTable {
  accountId: Parameters<typeof eq>[0];
  ibkrKey: Parameters<typeof eq>[0];
}

/**
 * Upsert über (Depot, ibkr_key); eine erneut geladene Zeile ersetzt die alte.
 * Zählt dabei, welche Zeilen neu sind, welche sich geändert haben (anderes
 * `raw`) und welche unverändert schon vorhanden waren.
 */
async function upsertFacts<T extends PgTable & FactTable & { raw: Parameters<typeof eq>[0] }>(
  tx: Tx,
  table: T,
  rows: T["$inferInsert"][],
): Promise<RowTally> {
  const tally = emptyTally();
  if (rows.length === 0) return tally;
  const set = excludedSet(table, ["id", "accountId", "ibkrKey"]);
  for (const part of chunks(rows)) {
    const byAccount = new Map<string, string[]>();
    for (const r of part as { accountId: string; ibkrKey: string }[]) {
      byAccount.set(r.accountId, [...(byAccount.get(r.accountId) ?? []), r.ibkrKey]);
    }
    const before = new Map<string, string>();
    for (const [accountId, keys] of byAccount) {
      const existing = (await tx
        .select({ key: table.ibkrKey, raw: table.raw } as never)
        .from(table as never)
        .where(and(eq(table.accountId, accountId), inArray(table.ibkrKey, keys)))) as {
        key: string;
        raw: Record<string, string>;
      }[];
      for (const e of existing) before.set(`${accountId}|${e.key}`, canonical(e.raw));
    }
    for (const r of part as { accountId: string; ibkrKey: string; raw: Record<string, string> }[]) {
      const old = before.get(`${r.accountId}|${r.ibkrKey}`);
      if (old === undefined) tally.new++;
      else if (old === canonical(r.raw)) tally.known++;
      else tally.updated++;
    }
    await tx
      .insert(table)
      .values(part)
      .onConflictDoUpdate({ target: [table.accountId, table.ibkrKey] as never, set: set as never });
  }
  return tally;
}

/** JSON mit sortierten Schlüsseln, damit jsonb aus der Datenbank vergleichbar ist. */
function canonical(raw: Record<string, string>): string {
  return JSON.stringify(
    Object.keys(raw)
      .sort()
      .map((k) => [k, raw[k]]),
  );
}

async function upsertInstruments(tx: Tx, all: FlexStatement["instruments"]): Promise<void> {
  const byConid = new Map(all.map((i) => [i.conid, i]));
  const rows = [...byConid.values()].map((i) => ({
    conid: i.conid,
    assetCategory: i.assetCategory,
    symbol: i.symbol,
    description: i.description,
    currency: i.currency,
    isin: i.isin,
    listingExchange: i.listingExchange,
    multiplier: i.multiplier,
    strike: i.strike,
    expiry: i.expiry,
    putCall: i.putCall,
    underlyingConid: i.underlyingConid,
    underlyingSymbol: i.underlyingSymbol,
  }));
  if (rows.length === 0) return;
  // Leere Werte überschreiben vorhandene Stammdaten nicht.
  const set = Object.fromEntries(
    Object.entries(getTableColumns(schema.instrument))
      .filter(([key]) => key !== "conid" && key !== "updatedAt")
      .map(([key, col]) => [
        key,
        sql.raw(`coalesce(excluded."${col.name}", "instrument"."${col.name}")`),
      ]),
  );
  for (const part of chunks(rows)) {
    await tx
      .insert(schema.instrument)
      .values(part)
      .onConflictDoUpdate({
        target: schema.instrument.conid,
        set: { ...set, updatedAt: new Date() },
      });
  }
}

async function upsertFxRates(tx: Tx, stmt: FlexStatement): Promise<number> {
  const rows = stmt.conversionRates.map((r) => ({
    reportDate: r.reportDate,
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rate: r.rate,
    source: "ibkr",
  }));
  for (const part of chunks(rows)) {
    await tx
      .insert(schema.fxRate)
      .values(part)
      .onConflictDoUpdate({
        target: [schema.fxRate.reportDate, schema.fxRate.fromCurrency, schema.fxRate.toCurrency],
        set: { rate: sql`excluded.rate` },
      });
  }
  return rows.length;
}

// ---------------------------------------------------------------- Zeilen

const meta = (
  accountId: string,
  rawStatementId: string,
  r: { key: string; raw: Record<string, string> },
) => ({
  accountId,
  ibkrKey: r.key,
  rawStatementId,
  raw: r.raw,
});

function tradeRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.trades.map((t) => ({
    ...meta(accountId, rawId, t),
    conid: t.conid,
    tradeId: t.tradeID,
    transactionId: t.transactionID,
    ibOrderId: t.ibOrderID,
    ibExecId: t.ibExecID,
    origTradeId: t.origTradeID,
    transactionType: t.transactionType,
    assetCategory: t.assetCategory,
    symbol: t.symbol,
    currency: t.currency,
    tradeDate: t.tradeDate,
    dateTime: t.dateTime,
    settleDate: t.settleDateTarget,
    buySell: t.buySell,
    openCloseIndicator: t.openCloseIndicator,
    quantity: t.quantity,
    tradePrice: t.tradePrice,
    tradeMoney: t.tradeMoney,
    proceeds: t.proceeds,
    taxes: t.taxes,
    ibCommission: t.ibCommission,
    ibCommissionCurrency: t.ibCommissionCurrency,
    netCash: t.netCash,
    cost: t.cost,
    fifoPnlRealized: t.fifoPnlRealized,
    mtmPnl: t.mtmPnl,
    closePrice: t.closePrice,
    fxRateToBase: t.fxRateToBase,
    notes: t.notes,
    orderType: t.orderType,
    exchange: t.exchange,
  }));
}

function lotRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.closedLots.map((l) => ({
    ...meta(accountId, rawId, l),
    conid: l.conid,
    tradeId: l.tradeID,
    tradeDate: l.tradeDate,
    dateTime: l.dateTime,
    openDateTime: l.openDateTime,
    buySell: l.buySell,
    quantity: l.quantity,
    tradePrice: l.tradePrice,
    cost: l.cost,
    fifoPnlRealized: l.fifoPnlRealized,
    currency: l.currency,
    fxRateToBase: l.fxRateToBase,
  }));
}

function optionRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.optionEvents.map((e) => ({
    ...meta(accountId, rawId, e),
    conid: e.conid,
    date: e.date,
    transactionType: e.transactionType,
    quantity: e.quantity,
    tradePrice: e.tradePrice,
    markPrice: e.markPrice,
    proceeds: e.proceeds,
    commissionsAndTax: e.commisionsAndTax,
    costBasis: e.costBasis,
    realizedPnl: e.realizedPnl,
    tradeId: e.tradeID,
    currency: e.currency,
    fxRateToBase: e.fxRateToBase,
  }));
}

function cashRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.cashTransactions.map((c) => ({
    ...meta(accountId, rawId, c),
    conid: c.conid,
    symbol: c.symbol,
    currency: c.currency,
    type: c.type,
    description: c.description,
    amount: c.amount,
    dateTime: c.dateTime,
    settleDate: c.settleDate,
    reportDate: c.reportDate,
    exDate: c.exDate,
    transactionId: c.transactionID,
    actionId: c.actionID,
    levelOfDetail: c.levelOfDetail,
    fxRateToBase: c.fxRateToBase,
  }));
}

function corpRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.corporateActions.map((c) => ({
    ...meta(accountId, rawId, c),
    conid: c.conid,
    actionId: c.actionID,
    transactionId: c.transactionID,
    type: c.type,
    description: c.actionDescription ?? c.description,
    reportDate: c.reportDate,
    dateTime: c.dateTime,
    quantity: c.quantity,
    amount: c.amount,
    proceeds: c.proceeds,
    value: c.value,
    fifoPnlRealized: c.fifoPnlRealized,
    currency: c.currency,
    fxRateToBase: c.fxRateToBase,
  }));
}

function transferRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.transfers.map((t) => ({
    ...meta(accountId, rawId, t),
    conid: t.conid,
    transactionId: t.transactionID,
    type: t.type,
    direction: t.direction,
    date: t.date ?? t.dateTime?.slice(0, 10) ?? null,
    quantity: t.quantity,
    transferPrice: t.transferPrice,
    positionAmount: t.positionAmount,
    positionAmountInBase: t.positionAmountInBase,
    cashTransfer: t.cashTransfer,
    counterpartyAccount: t.account,
    currency: t.currency,
    fxRateToBase: t.fxRateToBase,
  }));
}

function positionRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.openPositions.map((p) => ({
    ...meta(accountId, rawId, p),
    reportDate: p.reportDate,
    conid: p.conid,
    side: p.side,
    levelOfDetail: p.levelOfDetail,
    position: p.position,
    markPrice: p.markPrice,
    positionValue: p.positionValue,
    costBasisPrice: p.costBasisPrice,
    costBasisMoney: p.costBasisMoney,
    fifoPnlUnrealized: p.fifoPnlUnrealized,
    currency: p.currency,
    fxRateToBase: p.fxRateToBase,
    openDateTime: p.openDateTime,
  }));
}

function navRows(s: FlexStatement, accountId: string, rawId: string) {
  return s.navs.map((n) => ({
    ...meta(accountId, rawId, n),
    reportDate: n.reportDate,
    currency: n.currency,
    cash: n.cash,
    stock: n.stock,
    options: n.options,
    bonds: n.bonds,
    funds: n.funds,
    interestAccruals: n.interestAccruals,
    dividendAccruals: n.dividendAccruals,
    total: n.total,
    totalLong: n.totalLong,
    totalShort: n.totalShort,
  }));
}

function navChangeRows(s: FlexStatement, accountId: string, rawId: string) {
  const c = s.changeInNav;
  if (!c) return [];
  return [
    {
      ...meta(accountId, rawId, c),
      fromDate: c.fromDate,
      toDate: c.toDate,
      currency: c.currency,
      startingValue: c.startingValue,
      endingValue: c.endingValue,
      mtm: c.mtm,
      realized: c.realized,
      depositsWithdrawals: c.depositsWithdrawals,
      dividends: c.dividends,
      withholdingTax: c.withholdingTax,
      interest: c.interest,
      commissions: c.commissions,
      twr: c.twr,
    },
  ];
}
