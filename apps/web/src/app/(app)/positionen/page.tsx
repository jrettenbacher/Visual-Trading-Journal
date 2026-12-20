import { type Decimal, underlyingKey } from "@vtj/core";
import { addDays } from "@vtj/flex";
import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
import { ChoiceField } from "@/components/journal-inputs";
import { KpiStrip } from "@/components/kpi-strip";
import { OrderTable } from "@/components/order-table";
import {
  Amount,
  EmptyState,
  ExportLink,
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
import { fmtDate, fmtDaysUntil, fmtQuantity, fmtRelativeDate, fmtTime } from "@/lib/format";
import { LIMITS } from "@/lib/journal";
import { loadJournal } from "@/lib/journal-db";
import {
  choiceFilterOptions,
  filterCampaigns,
  journalChoices,
  positionNoteOf,
} from "@/lib/journal-views";
import { convertSafe, getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { legTotals, mergeOptionStats, today, toOptionStats, ZERO } from "@/lib/view-helpers";
import { POSITION_TABS } from "./tabs";

export const dynamic = "force-dynamic";

const RECENT_DAYS = [7, 14, 30, 90];

export default async function OpenPositionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const filters = { q: str(sp.q), risiko: str(sp.risiko), branche: str(sp.branche) };
  const q = filters.q;
  const days = RECENT_DAYS.includes(Number(str(sp.tage))) ? Number(str(sp.tage)) : 7;
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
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
  const campaigns = filterCampaigns(p, journal, "open", filters).sort((a, b) =>
    a.symbol.localeCompare(b.symbol),
  );
  const choices = journalChoices(journal);

  // Kurs je Stück der Aktie aus dem letzten Positionsbericht.
  const latestReport = new Map<string, string>();
  for (const op of p.input.openPositions) {
    const cur = latestReport.get(op.accountId);
    if (!cur || op.reportDate > cur) latestReport.set(op.accountId, op.reportDate);
  }
  const mark = new Map<string, { price: Decimal; value: Decimal }>();
  for (const op of p.input.openPositions) {
    if (latestReport.get(op.accountId) !== op.reportDate || !op.markPrice) continue;
    mark.set(`${op.accountId}|${op.instrument.conid}`, {
      price: op.markPrice,
      value: op.positionValue ?? op.markPrice.times(op.quantity),
    });
  }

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

  const rows = campaigns.map((c) => {
    const legs = legTotals(c);
    const stockLeg = c.legs.find((l) => l.instrument.putCall == null);
    const m = stockLeg ? mark.get(`${c.accountId}|${stockLeg.instrument.conid}`) : undefined;
    const stockValue = m?.value ?? null;
    const base = c.investedLong.plus(c.bound);
    const profitPct = c.profit && base.gt(0) ? c.profit.div(base) : null;
    for (const l of legs) {
      if (l.putCall === "C") sum.calls = sum.calls.plus(l.qty);
      else if (l.putCall === "P") sum.puts = sum.puts.plus(l.qty);
      else sum.stock = sum.stock.plus(l.qty);
    }
    sum.stockCost = sum.stockCost.plus(conv(c.stock.cost, c.currency));
    sum.orders += c.orderCount;
    sum.cash = sum.cash.plus(conv(c.cashflow.total, c.currency));
    sum.cashOpt = sum.cashOpt.plus(conv(c.cashflow.options, c.currency));
    sum.cashStk = sum.cashStk.plus(conv(c.cashflow.stocks, c.currency));
    sum.stockValue = sum.stockValue.plus(conv(stockValue, c.currency));
    sum.profit = sum.profit.plus(conv(c.profit, c.currency));
    sum.bound = sum.bound.plus(conv(c.bound, c.currency));
    sum.long = sum.long.plus(conv(c.investedLong, c.currency));
    sum.short = sum.short.plus(conv(c.investedShort, c.currency));
    const ccyC = c.currency;
    const note = positionNoteOf(journal, c);
    const rowDiffs = diffsByCampaign.get(`${c.accountId}|${c.underlyingKey}`) ?? [];
    return (
      <tr key={c.id} className={rowClass}>
        <td className={td}>
          <Link className="text-info" href={`/trades?q=${encodeURIComponent(c.symbol)}`}>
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
          {fmtRelativeDate(c.lastDate, t)}
          {c.lastDate >= addDays(t, -1) ? `, ${fmtTime(c.lastDateTime)}` : ""}
        </td>
        <td className={td}>{c.nextExpiry ? fmtDaysUntil(c.nextExpiry, t) : ""}</td>
        <td className={`${td} text-right`}>
          {c.stock.effectiveCost ? (
            <>
              <Amount value={c.stock.effectiveCost} currency={ccyC} />{" "}
              <span className="text-muted">
                (<Amount value={c.stock.avgCost} currency={ccyC} colored={false} />)
              </span>
            </>
          ) : null}
        </td>
        <td className={`${td} text-right`}>
          {c.stock.quantity.isZero() ? (
            <span className="text-muted">- / -</span>
          ) : (
            <>
              <Amount value={c.stock.cost} currency={ccyC} /> /{" "}
              <Amount value={c.stock.avgCost} currency={ccyC} />
            </>
          )}
        </td>
        <td className={`${td} text-right`}>{c.orderCount}</td>
        <td className={`${td} text-right`}>
          <Amount value={c.cashflow.total} currency={ccyC} /> /{" "}
          <Amount value={c.cashflow.options} currency={ccyC} /> /{" "}
          <Amount value={c.cashflow.stocks} currency={ccyC} />
        </td>
        <td className={`${td} text-right`}>
          {m ? (
            <>
              <Amount value={stockValue} currency={ccyC} /> /{" "}
              <Amount value={m.price} currency={ccyC} />
            </>
          ) : (
            <span className="text-muted">- / -</span>
          )}
        </td>
        <td className={`${td} text-right`}>
          <Amount value={c.profit} currency={ccyC} /> / <Pct value={profitPct} />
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
        <td className={td}>
          <OptionStatsBadges stats={toOptionStats(c.optionStats)} />
        </td>
      </tr>
    );
  });

  const since = addDays(t, -days);
  const recent = p.analysis.orders.filter(
    (o) => p.ibkrIds.has(o.accountId) && o.date > since && o.instrument.assetCategory !== "CASH",
  );

  return (
    <>
      <Tabs items={POSITION_TABS} active="/positionen" />
      <div className="mb-3 flex items-end justify-between gap-4">
        <KpiStrip portfolio={p} size="md" />
        <div className="flex items-center gap-2">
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
            ]}
          />
          <ExportLink view="positionen" params={filters} />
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
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="open-positions">
          <thead>
            <tr>
              <th className={th}>Symbol</th>
              <th className={th}>Anzahl Aktien und Optionen</th>
              <th className={th}>letzter Trade</th>
              <th className={th}>Nächster Verfall</th>
              <th
                className={`${th} text-right`}
                title="Einstand abzüglich aller Netto-Prämien der Kampagne je Aktie; in Klammern der Ø Kaufwert"
              >
                Effektiver Einstiegspreis / (nach Einbuchen)
              </th>
              <th className={`${th} text-right`}>Ø Kaufwert / pro Aktie</th>
              <th className={`${th} text-right`}>Trades</th>
              <th className={`${th} text-right`}>Σ Cashflow / Optionen / Aktien</th>
              <th className={`${th} text-right`}>aktueller Aktienwert / pro Stück</th>
              <th
                className={`${th} text-right`}
                title="Σ Cashflow + Marktwert; Prozent bezogen auf investiertes plus gebundenes Kapital"
              >
                Profit
              </th>
              <th
                className={`${th} text-right`}
                title="Strike × Multiplikator × Kontrakte ungedeckter Short-Optionen"
              >
                zusätzlicher Kapitalbedarf
              </th>
              <th className={`${th} text-right`}>Σ aktuell investiert / Long / Short</th>
              <th className={`${th} text-center`}>Risikoklasse</th>
              <th className={`${th} text-center`}>Branche</th>
              <th className={th}>Optionsstatistik</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={15} className={`${td} py-4 text-center text-muted`}>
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
                <td className={td}>Summe</td>
                <td className={td}>
                  <span className="inline-flex gap-1">
                    {!sum.stock.isZero() ? (
                      <QuantityPill quantity={sum.stock} putCall={null} />
                    ) : null}
                    {!sum.calls.isZero() ? <QuantityPill quantity={sum.calls} putCall="C" /> : null}
                    {!sum.puts.isZero() ? <QuantityPill quantity={sum.puts} putCall="P" /> : null}
                  </span>
                </td>
                <td colSpan={3} />
                <td className={`${td} text-right`}>
                  <Amount value={sum.stockCost} currency={ccy} converted />
                </td>
                <td className={`${td} text-right`}>{sum.orders}</td>
                <td className={`${td} text-right`}>
                  <Amount value={sum.cash} currency={ccy} converted /> /{" "}
                  <Amount value={sum.cashOpt} currency={ccy} converted /> /{" "}
                  <Amount value={sum.cashStk} currency={ccy} converted />
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={sum.stockValue} currency={ccy} converted />
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={sum.profit} currency={ccy} converted />
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={sum.bound} currency={ccy} digits={0} converted />
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={sum.long.plus(sum.short)} currency={ccy} converted /> /{" "}
                  <Amount value={sum.long} currency={ccy} converted /> /{" "}
                  <Amount value={sum.short} currency={ccy} converted />
                </td>
                <td colSpan={2} />
                <td className={td}>
                  <OptionStatsBadges
                    stats={mergeOptionStats(campaigns.map((c) => c.optionStats))}
                  />
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      <div className="mt-6 mb-2 flex items-center gap-3">
        <h2 className="font-display text-sm font-semibold">kürzliche Trades</h2>
        <nav aria-label="Zeitraum" className="flex gap-1 text-xs">
          {RECENT_DAYS.map((d) => (
            <Link
              key={d}
              href={`/positionen?${new URLSearchParams(
                Object.entries({ ...filters, tage: String(d) }).filter(([, v]) => v),
              ).toString()}`}
              aria-current={d === days ? "true" : undefined}
              className={`rounded border px-2 py-1 ${d === days ? "border-gold bg-raised text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {d} Tage
            </Link>
          ))}
        </nav>
      </div>
      <OrderTable orders={recent} portfolio={p} today={t} journal={journal} />
      <Link
        href="/trades"
        className="mt-2 inline-block text-xs font-semibold text-gold-text hover:text-gold"
      >
        » alle Trades ansehen
      </Link>
    </>
  );
}
