import { currencyPositions } from "@vtj/core";
import {
  Amount,
  EmptyState,
  rowClass,
  SearchForm,
  str,
  Tabs,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { fmtShortDate } from "@/lib/format";
import { convertSafe, getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { matches, today, ZERO } from "@/lib/view-helpers";
import { POSITION_TABS } from "../tabs";

export const dynamic = "force-dynamic";

export default async function CurrencyPositionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const q = str((await searchParams).q);
  const p = await getPortfolio(session.user.id);
  const tabs = <Tabs items={POSITION_TABS} active="/positionen/waehrungen" />;
  if (!p) {
    return (
      <>
        {tabs}
        <EmptyState>Noch kein Depot verbunden.</EmptyState>
      </>
    );
  }
  const t = today();
  const rows = currencyPositions(p.input).filter(
    (r) => p.ibkrIds.has(r.accountId) && matches(q, r.pair),
  );
  let sum = ZERO;
  let trades = 0;
  for (const r of rows) {
    sum = sum.plus(convertSafe(p, r.cashflow, r.currency, r.lastDate) ?? ZERO);
    trades += r.trades;
  }
  return (
    <>
      {tabs}
      <div className="mb-3 flex justify-end">
        <SearchForm q={q} />
      </div>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="currency-positions">
          <thead>
            <tr>
              <th className={th}>Symbol</th>
              <th className={th}>Datum ↓</th>
              <th className={`${th} text-right`}>Σ Cashflow</th>
              <th className={th}>Trades</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className={`${td} py-4 text-center text-muted`}>
                  Keine Devisen-Trades.
                </td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <tr key={`${r.accountId}|${r.pair}`} className={rowClass}>
                <td className={`${td} text-accent`}>{r.pair}</td>
                <td className={td}>{fmtShortDate(r.lastDate, t)}</td>
                <td className={`${td} text-right`}>
                  <Amount value={r.cashflow} currency={r.currency} />
                </td>
                <td className={td}>
                  {r.trades} ({r.spanDays} Tage)
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td className={td}>Summe</td>
                <td className={td} />
                <td className={`${td} text-right`}>
                  <Amount value={sum} currency={p.currency} converted />
                </td>
                <td className={td}>{trades}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </>
  );
}
