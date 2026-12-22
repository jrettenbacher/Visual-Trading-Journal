import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
import {
  RowSelect,
  type RowValues,
  SelectAll,
  SelectedSum,
  SelectionLabel,
  SelectionProvider,
} from "@/components/selection";
import { HintTh, SortTh } from "@/components/sort-header";
import {
  Amount,
  EmptyState,
  ExportLink,
  InstrumentPill,
  OptionStatsBadges,
  rowClass,
  str,
  Tabs,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { convertedCashflow, filterClosedPositions } from "@/lib/closed-positions";
import { fmtShortDate } from "@/lib/format";
import { loadJournal } from "@/lib/journal-db";
import { choiceFilterOptions, journalChoices } from "@/lib/journal-views";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import {
  applySort,
  CLOSED_POSITION_DEFAULT,
  closedPositionColumns,
  parseSort,
} from "@/lib/sorting";
import { mergeOptionStats, positionHref, today, ZERO } from "@/lib/view-helpers";
import { POSITION_TABS } from "../tabs";

export const dynamic = "force-dynamic";

export default async function ClosedPositionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const filters = { q: str(sp.q), risiko: str(sp.risiko), branche: str(sp.branche) };
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
  ]);
  const tabs = <Tabs items={POSITION_TABS} active="/positionen/abgeschlossen" />;
  if (!p) {
    return (
      <>
        {tabs}
        <EmptyState>Noch kein Depot verbunden.</EmptyState>
      </>
    );
  }
  const t = today();
  const columns = closedPositionColumns(p);
  const sort = parseSort(str(sp.sort), columns, CLOSED_POSITION_DEFAULT);
  const campaigns = applySort(filterClosedPositions(p, journal, filters), sort, columns);
  const sh = { sort, params: { ...filters, sort: str(sp.sort) } };
  const values: Record<string, RowValues> = {};
  const choices = journalChoices(journal);
  let sumCash = ZERO;
  let sumOpt = ZERO;
  let sumStk = ZERO;
  let orders = 0;
  for (const c of campaigns) {
    const cash = convertedCashflow(p, c, "total");
    const opt = convertedCashflow(p, c, "options");
    const stk = convertedCashflow(p, c, "stocks");
    values[c.id] = {
      cash: cash.toString(),
      opt: opt.toString(),
      stk: stk.toString(),
      orders: String(c.orderCount),
    };
    sumCash = sumCash.plus(cash);
    sumOpt = sumOpt.plus(opt);
    sumStk = sumStk.plus(stk);
    orders += c.orderCount;
  }
  const ccy = p.currency;
  const money = { kind: "money", currency: ccy, converted: true } as const;
  return (
    <>
      {tabs}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <FilterBar
          q={filters.q}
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
        <ExportLink view="abgeschlossen" params={{ ...filters, sort: str(sp.sort) }} />
      </div>
      <SelectionProvider values={values}>
        <div className="overflow-x-auto rounded border border-border bg-panel">
          <table className={tableClass} data-testid="closed-positions">
            <thead>
              <tr>
                <th className={`${th} w-6`}>
                  <SelectAll />
                </th>
                <SortTh label="Symbol" column="symbol" {...sh} />
                <SortTh label="Letzter Trade" column="letzter" first="desc" {...sh} />
                <SortTh label="Erster Trade" column="erster" first="desc" {...sh} />
                <SortTh
                  label="Σ Cashflow / Optionen / Aktien"
                  column="cashflow"
                  align="right"
                  first="desc"
                  hint="Ergebnis aller Trades des Basiswerts: Summe aller Zu- und Abflüsse nach Gebühren, aufgeteilt in Optionen und Aktien"
                  {...sh}
                />
                <SortTh
                  label="Trades"
                  column="trades"
                  first="desc"
                  hint="Anzahl Orders und Zeitspanne in Tagen vom ersten bis zum letzten Trade"
                  {...sh}
                />
                <HintTh
                  label="Optionsstatistik"
                  hint="Beendete Optionen je Art: Anteil verfallen (grün), zugeteilt bzw. ausgeübt (rot), geschlossen (grau)"
                />
              </tr>
            </thead>
            <tbody>
              {campaigns.length === 0 ? (
                <tr>
                  <td colSpan={7} className={`${td} py-4 text-center text-muted`}>
                    Keine abgeschlossenen Positionen.
                  </td>
                </tr>
              ) : null}
              {campaigns.map((c) => {
                const hasStock = c.hasStock;
                return (
                  <tr key={c.id} className={rowClass}>
                    <td className={`${td} w-6`}>
                      <RowSelect id={c.id} label={c.symbol} />
                    </td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-2">
                        <InstrumentPill assetCategory={hasStock ? "STK" : "OPT"} putCall={null} />
                        <Link className="text-info" href={positionHref(c.underlyingKey)}>
                          {c.symbol}
                        </Link>
                      </span>
                    </td>
                    <td className={td}>{fmtShortDate(c.lastDate, t)}</td>
                    <td className={td}>{fmtShortDate(c.firstDate, t)}</td>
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
                );
              })}
            </tbody>
            {campaigns.length > 0 ? (
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <td className={td} />
                  <td className={td}>
                    <SelectionLabel />
                  </td>
                  <td colSpan={2} />
                  <td className={`${td} text-right`}>
                    <SelectedSum column="cash" format={money}>
                      <Amount value={sumCash} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="opt" format={money}>
                      <Amount value={sumOpt} currency={ccy} converted />
                    </SelectedSum>{" "}
                    /{" "}
                    <SelectedSum column="stk" format={money}>
                      <Amount value={sumStk} currency={ccy} converted />
                    </SelectedSum>
                  </td>
                  <td className={td}>
                    <SelectedSum column="orders" format={{ kind: "count" }}>
                      {orders}
                    </SelectedSum>
                  </td>
                  <td className={td}>
                    <SelectedSum column="" format={{ kind: "hidden" }}>
                      <OptionStatsBadges
                        stats={mergeOptionStats(
                          campaigns.flatMap((c) => c.campaigns.map((k) => k.optionStats)),
                        )}
                      />
                    </SelectedSum>
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </SelectionProvider>
    </>
  );
}
