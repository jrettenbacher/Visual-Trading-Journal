import { type Decimal, underlyingKey } from "@vtj/core";
import { addDays } from "@vtj/flex";
import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
import { ChoiceField } from "@/components/journal-inputs";
import { KpiStrip } from "@/components/kpi-strip";
import { OrderTable } from "@/components/order-table";
import {
  RowSelect,
  type RowValues,
  SelectAll,
  SelectedSum,
  SelectionLabel,
  SelectionProvider,
} from "@/components/selection";
import { HintTh, SortTh } from "@/components/sort-header";
import { StrategyPicker } from "@/components/strategy-inputs";
import {
  Amount,
  EmptyState,
  EstimatedLevel,
  ExportLink,
  Hint,
  OptionStatsBadges,
  Pct,
  QuantityPill,
  rowClass,
  str,
  Tabs,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { filterClosedPositions } from "@/lib/closed-positions";
import { dividendRows, type TradeItem } from "@/lib/dividends";
import {
  displayDate,
  fmtDate,
  fmtDaysUntil,
  fmtQuantity,
  fmtRelativeDate,
  fmtTime,
} from "@/lib/format";
import { indexLevelOf, loadFundQuotes } from "@/lib/index-level";
import { LIMITS } from "@/lib/journal";
import { loadJournal } from "@/lib/journal-db";
import {
  choiceFilterOptions,
  filterCampaigns,
  journalChoices,
  positionNoteOf,
  strategyFilterOptions,
} from "@/lib/journal-views";
import { convertSafe, getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import {
  applySort,
  OPEN_POSITION_DEFAULT,
  ORDER_DEFAULT,
  openPositionColumns,
  orderColumns,
  parseSort,
} from "@/lib/sorting";
import { assignmentKey, strategyIdOf } from "@/lib/strategies";
import {
  legTotals,
  lotMethodLabel,
  markOf,
  mergeOptionStats,
  positionHref,
  today,
  toOptionStats,
  ZERO,
} from "@/lib/view-helpers";
import { POSITION_TABS } from "./tabs";

export const dynamic = "force-dynamic";

const RECENT_DAYS = [7, 14, 30, 90];
const RECENT_CLOSED_DAYS = 14;

export default async function OpenPositionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const filters = {
    q: str(sp.q),
    risiko: str(sp.risiko),
    branche: str(sp.branche),
    strategie: str(sp.strategie),
  };
  const q = filters.q;
  const days = RECENT_DAYS.includes(Number(str(sp.tage))) ? Number(str(sp.tage)) : 7;
  const [p, journal, quotes] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
    loadFundQuotes(),
  ]);
  if (!p) {
    return (
      <>
        <Tabs items={POSITION_TABS} active="/positionen" />
        <EmptyState>
          Noch kein Depot verbunden. Lege unter{" "}
          <Link className="text-gold-text hover:text-gold" href="/verbindungen">
            Verbindungen
          </Link>{" "}
          eine Flex-Verbindung an.
        </EmptyState>
      </>
    );
  }
  const t = today();
  const asOf = p.asOf ?? t;
  const ccy = p.currency;
  const columns = openPositionColumns(p, journal);
  const sort = parseSort(str(sp.sort), columns, OPEN_POSITION_DEFAULT);
  const campaigns = applySort(filterCampaigns(p, journal, "open", filters), sort, columns);
  const choices = journalChoices(journal);
  const strategies = journal.strategies.strategies.map(({ id, name }) => ({ id, name }));
  const pageParams = { ...filters, tage: str(sp.tage), sort: str(sp.sort), tsort: str(sp.tsort) };

  // Abgleich mit IBKR: Positionen, die der Rechenkern anders sieht als der
  // letzte Positionsbericht, und angenommene Verfälle (Buchung fehlte).
  const diffs = p.analysis.reconciliation.positions.filter((d) => p.ibkrIds.has(d.accountId));
  const assumed = p.analysis.syntheticExpiries.filter((e) => p.ibkrIds.has(e.accountId));
  const underlyingOf = new Map<string, string>();
  for (const op of p.input.openPositions) {
    underlyingOf.set(`${op.accountId}|${op.instrument.conid}`, underlyingKey(op.instrument));
  }
  for (const lot of p.analysis.fifo.openLots) {
    underlyingOf.set(`${lot.accountId}|${lot.instrument.conid}`, underlyingKey(lot.instrument));
  }
  const diffsByCampaign = new Map<string, typeof diffs>();
  for (const d of diffs) {
    const k = `${d.accountId}|${underlyingOf.get(`${d.accountId}|${d.conid}`) ?? d.conid}`;
    diffsByCampaign.set(k, [...(diffsByCampaign.get(k) ?? []), d]);
  }
  const splits = (p.input.splits ?? []).filter((sp) => p.ibkrIds.has(sp.accountId));
  const ids = [...p.ibkrIds];
  const warnings = p.analysis.warnings.filter(
    (w) =>
      ids.some((id) => w.startsWith(`${id} `) || w.startsWith(`${id}:`)) &&
      !w.includes("als verfallen angenommen"),
  );
  const ibkrAsOf = [...p.analysis.reconciliation.asOf.entries()]
    .filter(([a]) => p.ibkrIds.has(a))
    .map(([, d]) => d)
    .sort()
    .at(-1);

  const conv = (v: Decimal | null, from: string) =>
    v == null ? ZERO : (convertSafe(p, v, from, asOf) ?? ZERO);
  const money = { kind: "money", currency: ccy, converted: true } as const;
  const sh = { sort, params: pageParams };
  const sum = {
    stock: ZERO,
    calls: ZERO,
    puts: ZERO,
    stockCost: ZERO,
    orders: 0,
    cash: ZERO,
    cashOpt: ZERO,
    cashStk: ZERO,
    stockValue: ZERO,
    profit: ZERO,
    bound: ZERO,
    invested: ZERO,
    long: ZERO,
    short: ZERO,
  };

  const values: Record<string, RowValues> = {};
  const rows = campaigns.map((c) => {
    const h = c.history;
    const legs = legTotals(c);
    const m = markOf(p, c);
    const level = m ? null : indexLevelOf(c.symbol, quotes);
    const stockValue = m?.value ?? null;
    const cv = (v: Decimal | null) => (v == null ? null : conv(v, c.currency).toString());
    values[c.id] = {
      stock: legs.find((l) => l.putCall == null)?.qty.toString() ?? null,
      calls: legs.find((l) => l.putCall === "C")?.qty.toString() ?? null,
      puts: legs.find((l) => l.putCall === "P")?.qty.toString() ?? null,
      stockCost: cv(h.stockNetCost),
      orders: String(h.orderCount),
      cash: cv(h.cashflow.total),
      cashOpt: cv(h.cashflow.options),
      cashStk: cv(h.cashflow.stocks),
      stockValue: cv(stockValue),
      profit: cv(h.profit),
      bound: cv(c.bound),
      invested: cv(c.investedLong.plus(c.investedShort)),
      long: cv(c.investedLong),
      short: cv(c.investedShort),
    };
    const base = c.investedLong.plus(c.bound);
    const profitPct = h.profit && base.gt(0) ? h.profit.div(base) : null;
    for (const l of legs) {
      if (l.putCall === "C") sum.calls = sum.calls.plus(l.qty);
      else if (l.putCall === "P") sum.puts = sum.puts.plus(l.qty);
      else sum.stock = sum.stock.plus(l.qty);
    }
    sum.stockCost = sum.stockCost.plus(conv(h.stockNetCost ?? ZERO, c.currency));
    sum.orders += h.orderCount;
    sum.cash = sum.cash.plus(conv(h.cashflow.total, c.currency));
    sum.cashOpt = sum.cashOpt.plus(conv(h.cashflow.options, c.currency));
    sum.cashStk = sum.cashStk.plus(conv(h.cashflow.stocks, c.currency));
    sum.stockValue = sum.stockValue.plus(conv(stockValue, c.currency));
    sum.profit = sum.profit.plus(conv(h.profit, c.currency));
    sum.bound = sum.bound.plus(conv(c.bound, c.currency));
    sum.long = sum.long.plus(conv(c.investedLong, c.currency));
    sum.short = sum.short.plus(conv(c.investedShort, c.currency));
    const ccyC = c.currency;
    const note = positionNoteOf(journal, c);
    const strategyId = strategyIdOf(journal.strategies, c);
    const rowDiffs = diffsByCampaign.get(`${c.accountId}|${c.underlyingKey}`) ?? [];
    return (
      <tr key={c.id} className={rowClass}>
        <td className={`${td} w-6`}>
          <RowSelect id={c.id} label={c.symbol} />
        </td>
        <td className={td}>
          <Link
            className="text-info"
            href={positionHref(c.underlyingKey)}
            title="Alle Trades der Position mit laufenden Summen"
          >
            {c.symbol}
          </Link>
          {rowDiffs.length ? (
            <span
              className="ml-1 text-warning"
              title={`Weicht von IBKR ab: ${rowDiffs
                .map(
                  (d) =>
                    `${d.symbol} berechnet ${fmtQuantity(d.computed)}, IBKR ${fmtQuantity(d.ibkr)}`,
                )
                .join("; ")}`}
            >
              ⚠
            </span>
          ) : null}
        </td>
        <td className={td}>
          <span className="inline-flex gap-1">
            {legs.map((l) => (
              <QuantityPill key={l.putCall ?? "S"} quantity={l.qty} putCall={l.putCall} />
            ))}
          </span>
        </td>
        <td className={td}>
          {fmtRelativeDate(displayDate(c.lastDateTime, c.lastDate), t)}
          {c.lastDate >= addDays(t, -1) ? `, ${fmtTime(c.lastDateTime)}` : ""}
        </td>
        <td className={td}>{c.nextExpiry ? fmtDaysUntil(c.nextExpiry, t) : ""}</td>
        <td className={`${td} text-right`}>
          {h.effectiveCost == null ? null : h.effectiveIfAssigned ? (
            <span className="text-muted" title="Break-even bei Zuteilung der Short Puts">
              (<Amount value={h.effectiveCost} currency={ccyC} colored={false} />)
            </span>
          ) : (
            <Amount value={h.effectiveCost} currency={ccyC} />
          )}
        </td>
        <td className={`${td} text-right`}>
          {c.stock.quantity.isZero() ? (
            <span className="text-muted">- / -</span>
          ) : (
            <>
              <Amount value={h.stockNetCost} currency={ccyC} /> /{" "}
              <Amount value={h.stockNetAvg} currency={ccyC} />
            </>
          )}
        </td>
        <td className={`${td} text-right`}>{h.orderCount}</td>
        <td className={`${td} text-right`}>
          <Amount value={h.cashflow.total} currency={ccyC} /> /{" "}
          <Amount value={h.cashflow.options} currency={ccyC} /> /{" "}
          <Amount value={h.cashflow.stocks} currency={ccyC} />
        </td>
        <td className={`${td} text-right`}>
          {m ? (
            <>
              <Amount value={stockValue} currency={ccyC} /> /{" "}
              <Amount value={m.price} currency={ccyC} />
            </>
          ) : level ? (
            <>
              <span className="text-muted">- /</span> <EstimatedLevel level={level} />
            </>
          ) : (
            <span className="text-muted">- / -</span>
          )}
        </td>
        <td className={`${td} text-right`}>
          <Amount value={h.profit} currency={ccyC} /> / <Pct value={profitPct} />
        </td>
        <td className={`${td} text-right`}>
          <Amount value={c.bound} currency={ccyC} digits={0} dash />
        </td>
        <td className={`${td} text-right`}>
          <Amount value={c.investedLong.plus(c.investedShort)} currency={ccyC} /> /{" "}
          <Amount value={c.investedLong} currency={ccyC} dash /> /{" "}
          <Amount value={c.investedShort} currency={ccyC} dash />
        </td>
        <td className={`${td} text-center`}>
          <ChoiceField
            field="riskClass"
            underlyingKey={c.underlyingKey}
            symbol={c.symbol}
            initial={note.riskClass}
            options={choices.riskClasses}
            label="Risikoklasse"
            maxLength={LIMITS.riskClass}
          />
        </td>
        <td className={`${td} text-center`}>
          <ChoiceField
            field="sector"
            underlyingKey={c.underlyingKey}
            symbol={c.symbol}
            initial={note.sector}
            options={choices.sectors}
            label="Branche"
            maxLength={LIMITS.sector}
          />
        </td>
        <td className={`${td} text-center`}>
          {strategies.length ? (
            <StrategyPicker
              target={{
                ibkrAccountId: c.accountId,
                underlyingKey: c.underlyingKey,
                symbol: c.symbol,
              }}
              strategies={strategies}
              initial={strategyId}
              // Zuordnung beginnt erst später: Auswahl hier nimmt diese Kampagne dazu.
              since={
                strategyId == null &&
                journal.strategies.assignments.has(assignmentKey(c.accountId, c.underlyingKey))
                  ? c.firstDate
                  : undefined
              }
            />
          ) : (
            <Link
              href="/strategien"
              className="text-muted hover:text-ink"
              title="Zuerst unter „Strategien“ eine Strategie anlegen"
            >
              k.A.
            </Link>
          )}
        </td>
        <td className={td}>
          <OptionStatsBadges stats={toOptionStats(h.optionStats)} />
        </td>
      </tr>
    );
  });

  // Kürzlich geschlossen: Basiswerte ohne offene Position, deren letzter
  // Trade höchstens 14 Tage zurückliegt (zusammengefasst wie im Reiter).
  const closedSince = addDays(t, -RECENT_CLOSED_DAYS);
  const recentlyClosed = filterClosedPositions(p, journal, filters)
    .filter((c) => c.lastDate >= closedSince)
    .sort((a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0));

  const since = addDays(t, -days);
  const orderCols = orderColumns(p, journal);
  const recentSort = parseSort(str(sp.tsort), orderCols, ORDER_DEFAULT);
  // Wie die Trade-Liste mit Dividenden und Kommissionsanpassungen; der Tag vor
  // genau `days` Tagen zählt mit (wie in der Referenz).
  const recent: TradeItem[] = [
    ...p.analysis.orders.filter(
      (o) => p.ibkrIds.has(o.accountId) && o.date >= since && o.instrument.assetCategory !== "CASH",
    ),
    ...dividendRows(p).filter((d) => d.date >= since),
  ];

  return (
    <>
      <Tabs items={POSITION_TABS} active="/positionen" />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
        <div className="hidden md:block">
          <KpiStrip portfolio={p} size="md" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterBar
            q={q}
            hidden={{ tage: str(sp.tage) }}
            selects={[
              {
                name: "risiko",
                label: "Risikoklasse",
                value: filters.risiko,
                options: choiceFilterOptions("alle Risikoklassen", choices.riskClasses),
              },
              {
                name: "branche",
                label: "Branche",
                value: filters.branche,
                options: choiceFilterOptions("alle Branchen", choices.sectors),
              },
              ...(strategies.length
                ? [
                    {
                      name: "strategie",
                      label: "Strategie",
                      value: filters.strategie,
                      options: strategyFilterOptions(journal),
                    },
                  ]
                : []),
            ]}
          />
          <ExportLink view="positionen" params={{ ...filters, sort: str(sp.sort) }} />
        </div>
      </div>
      {diffs.length || assumed.length || splits.length || warnings.length ? (
        <details
          className="mb-3 rounded border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
          data-testid="ibkr-diffs"
        >
          <summary className="cursor-pointer">
            {diffs.length
              ? `${diffs.length} Position${diffs.length === 1 ? "" : "en"} weich${diffs.length === 1 ? "t" : "en"} vom letzten IBKR-Bericht${ibkrAsOf ? ` (${fmtDate(ibkrAsOf)})` : ""} ab`
              : ibkrAsOf
                ? "Bestände stimmen mit IBKR überein"
                : "Kein IBKR-Positionsbericht zum Abgleich"}
            {assumed.length
              ? `; ${assumed.length} Option${assumed.length === 1 ? "" : "en"} ohne Verfallsbuchung als verfallen angenommen`
              : ""}
            {splits.length
              ? `; ${splits.length} Split-Buchung${splits.length === 1 ? "" : "en"} verrechnet`
              : ""}
            {warnings.length
              ? `; ${warnings.length} Hinweis${warnings.length === 1 ? "" : "e"} des Rechenkerns`
              : ""}
          </summary>
          <p className="mt-2 text-muted">
            Ursache sind fast immer fehlende Buchungen in den importierten Flex-Daten (Lücke in der
            Historie, Zuteilung oder Verfall nicht in der Query). Optionen, deren Verfallstag vorbei
            ist und die IBKR nicht mehr führt, schließt der Rechenkern als verfallen.
          </p>
          {diffs.length ? (
            <table className="mt-2">
              <thead>
                <tr>
                  <th className="pr-4 text-left font-normal text-muted">Instrument</th>
                  <th className="pr-4 text-right font-normal text-muted">berechnet</th>
                  <th className="text-right font-normal text-muted">IBKR</th>
                </tr>
              </thead>
              <tbody>
                {diffs.map((d) => (
                  <tr key={`${d.accountId}|${d.conid}`}>
                    <td className="pr-4">{d.symbol}</td>
                    <td className="pr-4 text-right">{fmtQuantity(d.computed)}</td>
                    <td className="text-right">{fmtQuantity(d.ibkr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {assumed.length ? (
            <ul className="mt-2 list-disc pl-5">
              {assumed.map((e) => (
                <li key={e.key}>
                  {e.instrument.symbol}: {fmtQuantity(e.quantity.neg())} Kontrakte, Verfall{" "}
                  {fmtDate(e.tradeDate)}
                </li>
              ))}
            </ul>
          ) : null}
          {splits.length ? (
            <ul className="mt-2 list-disc pl-5" data-testid="splits">
              {splits.map((sp) => (
                <li key={`${sp.accountId}|${sp.key}`}>
                  Split {sp.instrument.symbol} ({sp.instrument.conid}) am {fmtDate(sp.date)}:{" "}
                  {fmtQuantity(sp.quantity)} Stück{sp.description ? `, ${sp.description}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          {warnings.length ? (
            <ul className="mt-2 list-disc pl-5">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
        </details>
      ) : null}
      <SelectionProvider values={values}>
        <div className="overflow-x-auto rounded border border-border bg-panel">
          <table className={tableClass} data-testid="open-positions">
            <thead>
              <tr>
                <th className={`${th} w-6`}>
                  <SelectAll />
                </th>
                <SortTh label="Symbol" column="symbol" {...sh} />
                <SortTh
                  label="Anzahl Aktien und Optionen"
                  column="anzahl"
                  first="desc"
                  hint="Aktueller Bestand der Position: Aktien sowie Calls (C) und Puts (P) in Kontrakten"
                  {...sh}
                />
                <SortTh label="letzter Trade" column="letzter" first="desc" {...sh} />
                <SortTh
                  label="Nächster Verfall"
                  column="verfall"
                  hint="Tage, bis die früheste Option der Position verfällt"
                  {...sh}
                />
                <SortTh
                  label="Effektiver Einstiegspreis / (nach Einbuchen)"
                  column="einstieg"
                  align="right"
                  hint="−Σ Cashflow aller Trades des Basiswerts je Aktie (Aktien und Optionen, nach Gebühren). Ohne Aktien in Klammern: Break-even bei Zuteilung der Short Puts = Strike − Cashflow je Aktie"
                  {...sh}
                />
                <SortTh
                  label="Ø Kaufwert / pro Aktie"
                  column="kaufwert"
                  align="right"
                  first="desc"
                  hint={`Einstand der offenen Aktien-Lots (${lotMethodLabel(p)}) abzüglich realisierter Aktiengewinne (zuzüglich -verluste) aller Runden des Basiswerts, gesamt und je Aktie. Optionsprämien sind nicht eingerechnet.`}
                  {...sh}
                />
                <SortTh
                  label="Trades"
                  column="trades"
                  align="right"
                  first="desc"
                  hint="Anzahl Orders aller Runden des Basiswerts (seit „Hier neue Position beginnen“); Teilausführungen zählen einmal"
                  {...sh}
                />
                <SortTh
                  label="Σ Cashflow / Optionen / Aktien"
                  column="cashflow"
                  align="right"
                  first="desc"
                  hint="Summe aller Zu- und Abflüsse aller Trades des Basiswerts nach Gebühren, aufgeteilt in Optionen und Aktien"
                  {...sh}
                />
                <SortTh
                  label="aktueller Aktienwert / pro Stück"
                  column="wert"
                  align="right"
                  first="desc"
                  hint="Marktwert der Aktien und Kurs laut letztem IBKR-Positionsbericht; bei Index-Optionen (RUT, SPX) der genäherte Indexstand (≈) aus dem Kurs eines Indexfonds"
                  {...sh}
                />
                <SortTh
                  label="Profit"
                  column="profit"
                  align="right"
                  first="desc"
                  hint="Σ Cashflow + Marktwert der offenen Bestände; Prozent bezogen auf investiertes plus gebundenes Kapital"
                  {...sh}
                />
                <SortTh
                  label="zusätzlicher Kapitalbedarf"
                  column="kapitalbedarf"
                  align="right"
                  first="desc"
                  hint="Strike × Multiplikator × Kontrakte ungedeckter Short-Optionen; bei Spreads nur die Spreadbreite, bei Short Calls und Puts zugleich nur die größere Seite"
                  {...sh}
                />
                <SortTh
                  label="Σ aktuell investiert / Long / Short"
                  column="investiert"
                  align="right"
                  first="desc"
                  hint="Kaufwert der offenen Aktien- und Optionspakete; frühere Gewinne und Verluste sind nicht eingerechnet"
                  {...sh}
                />
                <SortTh
                  label="Risikoklasse"
                  column="risiko"
                  align="center"
                  hint="Risikoeinstufung des Basiswerts, gilt für alle Depots"
                  {...sh}
                />
                <SortTh
                  label="Branche"
                  column="branche"
                  align="center"
                  hint="Sektor bzw. Branche des Basiswerts, gilt für alle Depots"
                  {...sh}
                />
                <SortTh
                  label="Strategie"
                  column="strategie"
                  align="center"
                  hint="Strategie des Basiswerts in diesem Depot; Auswertung und Dokumentation unter „Strategien“"
                  {...sh}
                />
                <HintTh
                  label="Optionsstatistik"
                  hint="Beendete Optionen je Art (-P verkaufte Puts, -C verkaufte Calls, +P/+C gekaufte): Anteil verfallen (grün), zugeteilt bzw. ausgeübt (rot), geschlossen (grau)"
                />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={17} className={`${td} py-4 text-center text-muted`}>
                    Keine offenen Positionen.
                  </td>
                </tr>
              ) : (
                rows
              )}
            </tbody>
            {rows.length > 0 ? (
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <td className={td} />
                  <td className={td}>
                    <SelectionLabel />
                  </td>
                  <td className={td}>
                    <span className="inline-flex gap-1">
                      <SelectedSum column="stock" format={{ kind: "quantity", putCall: null }}>
                        {!sum.stock.isZero() ? (
                          <QuantityPill quantity={sum.stock} putCall={null} />
                        ) : null}
                      </SelectedSum>
                      <SelectedSum column="calls" format={{ kind: "quantity", putCall: "C" }}>
                        {!sum.calls.isZero() ? (
                          <QuantityPill quantity={sum.calls} putCall="C" />
                        ) : null}
                      </SelectedSum>
                      <SelectedSum column="puts" format={{ kind: "quantity", putCall: "P" }}>
                        {!sum.puts.isZero() ? (
                          <QuantityPill quantity={sum.puts} putCall="P" />
                        ) : null}
                      </SelectedSum>
                    </span>
                  </td>
                  <td colSpan={3} />
                  <td className={`${td} text-right`}>
                    <SelectedSum column="stockCost" format={money}>
                      <Amount value={sum.stockCost} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="orders" format={{ kind: "count" }}>
                      {sum.orders}
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="cash" format={money}>
                      <Amount value={sum.cash} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="cashOpt" format={money}>
                      <Amount value={sum.cashOpt} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="cashStk" format={money}>
                      <Amount value={sum.cashStk} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="stockValue" format={money}>
                      <Amount value={sum.stockValue} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="profit" format={money}>
                      <Amount value={sum.profit} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="bound" format={{ ...money, digits: 0 }}>
                      <Amount value={sum.bound} currency={ccy} digits={0} converted />
                    </SelectedSum>
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum column="invested" format={money}>
                      <Amount value={sum.long.plus(sum.short)} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="long" format={money}>
                      <Amount value={sum.long} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="short" format={money}>
                      <Amount value={sum.short} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td colSpan={3} />
                  <td className={td}>
                    <SelectedSum column="" format={{ kind: "hidden" }}>
                      <OptionStatsBadges
                        stats={mergeOptionStats(campaigns.map((c) => c.history.optionStats))}
                      />
                    </SelectedSum>
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </SelectionProvider>

      <div className="mt-6 mb-2 flex items-center gap-2">
        <h2 className="font-display text-sm font-semibold">kürzlich geschlossene Positionen</h2>
        <Hint
          text={`Positionen, die in den letzten ${RECENT_CLOSED_DAYS} Tagen auf null gegangen sind, mit ihrem Ergebnis`}
        />
      </div>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="recently-closed">
          <thead>
            <tr>
              <th className={th}>Symbol</th>
              <th className={th}>Geschlossen</th>
              <th className={th}>Eröffnet</th>
              <HintTh
                label="Σ Cashflow / Optionen / Aktien"
                align="right"
                hint="Ergebnis aller Trades des Basiswerts: Summe aller Zu- und Abflüsse nach Gebühren, aufgeteilt in Optionen und Aktien"
              />
              <th className={th}>Trades</th>
              <HintTh
                label="Optionsstatistik"
                hint="Beendete Optionen je Art: Anteil verfallen (grün), zugeteilt bzw. ausgeübt (rot), geschlossen (grau)"
              />
            </tr>
          </thead>
          <tbody>
            {recentlyClosed.length === 0 ? (
              <tr>
                <td colSpan={6} className={`${td} py-3 text-center text-muted`}>
                  In den letzten {RECENT_CLOSED_DAYS} Tagen wurde keine Position geschlossen.
                </td>
              </tr>
            ) : null}
            {recentlyClosed.map((c) => (
              <tr key={c.id} className={rowClass}>
                <td className={td}>
                  <Link className="text-info" href={positionHref(c.underlyingKey)}>
                    {c.symbol}
                  </Link>
                </td>
                <td className={td}>{fmtRelativeDate(c.lastDate, t)}</td>
                <td className={td}>{fmtDate(c.firstDate)}</td>
                <td className={`${td} text-right`}>
                  <Amount value={c.cashflow.total} currency={c.currency} /> /{" "}
                  <Amount value={c.cashflow.options} currency={c.currency} /> /{" "}
                  <Amount value={c.cashflow.stocks} currency={c.currency} />
                </td>
                <td className={td}>
                  {c.orderCount} ({c.holdingDays} Tage)
                </td>
                <td className={td}>
                  <OptionStatsBadges stats={c.optionStats} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Link
        href="/positionen/abgeschlossen"
        className="mt-2 inline-block text-xs font-semibold text-gold-text hover:text-gold"
      >
        » alle abgeschlossenen Positionen
      </Link>

      <div className="mt-6 mb-2 flex items-center gap-3">
        <h2 className="font-display text-sm font-semibold">kürzliche Trades</h2>
        <nav aria-label="Zeitraum" className="flex gap-1 text-xs">
          {RECENT_DAYS.map((d) => (
            <Link
              key={d}
              href={`/positionen?${new URLSearchParams(
                Object.entries({ ...pageParams, tage: String(d) }).filter(([, v]) => v),
              ).toString()}`}
              aria-current={d === days ? "true" : undefined}
              className={`rounded border px-2 py-1 ${d === days ? "border-gold bg-raised text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {d} Tage
            </Link>
          ))}
        </nav>
      </div>
      <OrderTable
        orders={applySort(recent, recentSort, orderCols)}
        portfolio={p}
        today={t}
        journal={journal}
        sort={{ state: recentSort, param: "tsort", params: pageParams }}
      />
      <Link
        href="/trades"
        className="mt-2 inline-block text-xs font-semibold text-gold-text hover:text-gold"
      >
        » alle Trades ansehen
      </Link>
    </>
  );
}
