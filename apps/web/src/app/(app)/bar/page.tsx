import { FilterBar } from "@/components/filter-bar";
import { CommentField, MoodPicker } from "@/components/journal-inputs";
import {
  Amount,
  EmptyState,
  ExportLink,
  Pagination,
  pageParams,
  rowClass,
  str,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { fmtShortDate, fmtTime } from "@/lib/format";
import { MOOD_FILTERS } from "@/lib/journal";
import { loadJournal } from "@/lib/journal-db";
import { COMMENT_FILTERS, filterCash } from "@/lib/journal-views";
import { convertSafe, getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { today, ZERO } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

export default async function CashPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const filters = { q: str(sp.q), stimmung: str(sp.stimmung), kommentar: str(sp.kommentar) };
  const { page, size } = pageParams(sp, 25);
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
  ]);
  const header = (
    <div className="mb-3 flex items-center justify-between gap-4">
      <h1 className="text-lg font-semibold">Bar-Transaktionen</h1>
      <div className="flex items-center gap-2">
        <FilterBar
          q={filters.q}
          selects={[
            { name: "stimmung", label: "Stimmung", value: filters.stimmung, options: MOOD_FILTERS },
            {
              name: "kommentar",
              label: "Kommentar",
              value: filters.kommentar,
              options: COMMENT_FILTERS,
            },
          ]}
        />
        {p ? <ExportLink view="bar" params={filters} /> : null}
      </div>
    </div>
  );
  if (!p) {
    return (
      <>
        {header}
        <EmptyState>Noch kein Depot verbunden.</EmptyState>
      </>
    );
  }
  const t = today();
  const rows = filterCash(p, journal, filters);
  let sum = ZERO;
  let incomplete = false;
  for (const r of rows) {
    const v = convertSafe(p, r.amount, r.currency, r.date);
    if (v == null) incomplete = true;
    sum = sum.plus(v ?? ZERO);
  }
  const pageRows = rows.slice((page - 1) * size, page * size);
  return (
    <>
      {header}
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="cash-table">
          <thead>
            <tr>
              <th className={th}>Datum ↓</th>
              <th className={th}>Typ</th>
              <th className={`${th} text-right`}>Cashflow</th>
              <th className={th}>Beschreibung</th>
              <th className={th}>Symbol</th>
              <th className={`${th} text-center`}>Stimmung</th>
              <th className={th}>Kommentar</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td colSpan={7} className={`${td} py-4 text-center text-muted`}>
                  Keine Bar-Transaktionen.
                </td>
              </tr>
            ) : null}
            {pageRows.map((r) => (
              <tr key={r.refKey} className={rowClass}>
                <td className={td}>
                  <div>{fmtShortDate(r.date, t)}</div>
                  {fmtTime(r.dateTime) !== "00:00" ? (
                    <div className="text-[10px] text-muted">{fmtTime(r.dateTime)}</div>
                  ) : null}
                </td>
                <td className={td} title={r.cls.unknown ? `IBKR-Typ: ${r.type}` : undefined}>
                  {r.cls.label}
                  {r.cls.unknown ? <span className="text-amber-300"> ({r.type})</span> : null}
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={r.amount} currency={r.currency} />
                </td>
                <td className={td}>{r.description}</td>
                <td className={td}>
                  {r.symbol ? (
                    <a className="text-accent" href={`/trades?q=${encodeURIComponent(r.symbol)}`}>
                      {r.symbol}
                    </a>
                  ) : (
                    "-"
                  )}
                </td>
                <td className={`${td} text-center text-gray-200`}>
                  <MoodPicker kind="cash" refKey={r.refKey} initial={r.note.mood} />
                </td>
                <td className={`${td} text-gray-200`}>
                  <CommentField kind="cash" refKey={r.refKey} initial={r.note.comment} />
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td className={td}>Summe</td>
                <td className={td}>
                  {incomplete ? (
                    <span className="text-[11px] font-normal text-amber-300">
                      Kurse fehlen, Summe unvollständig
                    </span>
                  ) : null}
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={sum} currency={p.currency} converted />
                </td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <Pagination page={page} pageSize={size} total={rows.length} params={filters} />
    </>
  );
}
