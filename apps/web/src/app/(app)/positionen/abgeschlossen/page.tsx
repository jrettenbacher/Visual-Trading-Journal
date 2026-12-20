import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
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
import { fmtShortDate } from "@/lib/format";
import { loadJournal } from "@/lib/journal-db";
import { choiceFilterOptions, filterCampaigns, journalChoices } from "@/lib/journal-views";
import { convertSafe, getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { mergeOptionStats, today, toOptionStats, ZERO } from "@/lib/view-helpers";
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
  const campaigns = filterCampaigns(p, journal, "closed", filters).sort((a, b) =>
    b.cashflow.total.cmp(a.cashflow.total),
  );
  const choices = journalChoices(journal);
  let sumCash = ZERO;
  let sumOpt = ZERO;
  let sumStk = ZERO;
  let orders = 0;
  for (const c of campaigns) {
    const conv = (v: typeof ZERO) => convertSafe(p, v, c.currency, c.lastDate) ?? ZERO;
    sumCash = sumCash.plus(conv(c.cashflow.total));
    sumOpt = sumOpt.plus(conv(c.cashflow.options));
    sumStk = sumStk.plus(conv(c.cashflow.stocks));
    orders += c.orderCount;
  }
  const ccy = p.currency;
  return (
    <>
      {tabs}
      <div className="mb-3 flex items-center justify-end gap-2">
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
        <ExportLink view="abgeschlossen" params={filters} />
      </div>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="closed-positions">
          <thead>
            <tr>
              <th className={th}>Symbol</th>
              <th className={th}>Letzter Trade</th>
              <th className={th}>Erster Trade</th>
              <th className={`${th} text-right`}>Σ Cashflow / Optionen / Aktien ↓</th>
              <th className={th}>Trades</th>
              <th className={th}>Optionsstatistik</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.length === 0 ? (
              <tr>
                <td colSpan={6} className={`${td} py-4 text-center text-muted`}>
                  Keine abgeschlossenen Positionen.
                </td>
              </tr>
            ) : null}
            {campaigns.map((c) => {
              const hasStock = c.legs.length > 0 || !c.cashflow.stocks.isZero();
              return (
                <tr key={c.id} className={rowClass}>
                  <td className={td}>
                    <span className="inline-flex items-center gap-2">
                      <InstrumentPill assetCategory={hasStock ? "STK" : "OPT"} putCall={null} />
                      <Link
                        className="text-accent"
                        href={`/trades?q=${encodeURIComponent(c.symbol)}`}
                      >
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
                    <OptionStatsBadges stats={toOptionStats(c.optionStats)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
          {campaigns.length > 0 ? (
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td className={td}>Summe</td>
                <td colSpan={2} />
                <td className={`${td} text-right`}>
                  <Amount value={sumCash} currency={ccy} converted /> /{" "}
                  <Amount value={sumOpt} currency={ccy} converted /> /{" "}
                  <Amount value={sumStk} currency={ccy} converted />
                </td>
                <td className={td}>{orders}</td>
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
    </>
  );
}
