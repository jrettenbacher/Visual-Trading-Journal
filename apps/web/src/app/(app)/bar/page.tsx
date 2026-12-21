import { FilterBar } from "@/components/filter-bar";
import { CommentField, MoodPicker } from "@/components/journal-inputs";
import {
  RowSelect,
  type RowValues,
  SelectAll,
  SelectedSum,
  SelectionLabel,
  SelectionProvider,
} from "@/components/selection";
import { SortTh } from "@/components/sort-header";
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
import { applySort, CASH_DEFAULT, cashColumns, parseSort } from "@/lib/sorting";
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
    <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
      <h1 className="font-display text-lg font-semibold">Bar-Transaktionen</h1>
      <div className="flex flex-wrap items-center gap-2">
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
        {p ? <ExportLink view="bar" params={{ ...filters, sort: str(sp.sort) }} /> : null}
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
  const columns = cashColumns(p);
  const sort = parseSort(str(sp.sort), columns, CASH_DEFAULT);
  const rows = applySort(filterCash(p, journal, filters), sort, columns);
  let sum = ZERO;
  let incomplete = false;
  for (const r of rows) {
    const v = convertSafe(p, r.amount, r.currency, r.date);
    if (v == null) incomplete = true;
    sum = sum.plus(v ?? ZERO);
  }
  const pageRows = rows.slice((page - 1) * size, page * size);
  const values: Record<string, RowValues> = {};
  for (const r of pageRows) {
    values[r.refKey] = {
      cash: convertSafe(p, r.amount, r.currency, r.date)?.toString() ?? null,
      mood: r.note.mood == null ? null : String(r.note.mood),
    };
  }
  const sh = { sort, params: { ...filters, sort: str(sp.sort), size: str(sp.size) } };
  return (
    <>
      {header}
      <SelectionProvider values={values}>
        <div className="overflow-x-auto rounded border border-border bg-panel">
          <table className={tableClass} data-testid="cash-table">
            <thead>
              <tr>
                <th className={`${th} w-6`}>
                  <SelectAll />
                </th>
                <SortTh label="Datum" column="datum" first="desc" {...sh} />
                <SortTh label="Typ" column="typ" {...sh} />
                <SortTh label="Cashflow" column="cashflow" align="right" first="desc" {...sh} />
                <SortTh label="Beschreibung" column="beschreibung" {...sh} />
                <SortTh label="Symbol" column="symbol" {...sh} />
                <SortTh label="Stimmung" column="stimmung" align="center" first="desc" {...sh} />
                <SortTh label="Kommentar" column="kommentar" {...sh} />
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className={`${td} py-4 text-center text-muted`}>
                    Keine Bar-Transaktionen.
                  </td>
                </tr>
              ) : null}
              {pageRows.map((r) => (
                <tr key={r.refKey} className={rowClass}>
                  <td className={`${td} w-6`}>
                    <RowSelect id={r.refKey} label={r.cls.label} />
                  </td>
                  <td className={td}>
                    <div>{fmtShortDate(r.date, t)}</div>
                    {fmtTime(r.dateTime) !== "00:00" ? (
                      <div className="text-[10px] text-muted">{fmtTime(r.dateTime)}</div>
                    ) : null}
                  </td>
                  <td className={td} title={r.cls.unknown ? `IBKR-Typ: ${r.type}` : undefined}>
                    {r.cls.label}
                    {r.cls.unknown ? <span className="text-warning"> ({r.type})</span> : null}
                  </td>
                  <td className={`${td} text-right`}>
                    <Amount value={r.amount} currency={r.currency} />
                  </td>
                  <td className={td}>{r.description}</td>
                  <td className={td}>
                    {r.symbol ? (
                      <a className="text-info" href={`/trades?q=${encodeURIComponent(r.symbol)}`}>
                        {r.symbol}
                      </a>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td className={`${td} text-center text-ink`}>
                    <MoodPicker kind="cash" refKey={r.refKey} initial={r.note.mood} />
                  </td>
                  <td className={`${td} text-ink`}>
                    <CommentField kind="cash" refKey={r.refKey} initial={r.note.comment} />
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 ? (
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <td className={td} />
                  <td className={td}>
                    <SelectionLabel />
                  </td>
                  <td className={td}>
                    {incomplete ? (
                      <span className="text-[11px] font-normal text-warning">
                        Kurse fehlen, Summe unvollständig
                      </span>
                    ) : null}
                  </td>
                  <td className={`${td} text-right`}>
                    <SelectedSum
                      column="cash"
                      format={{ kind: "money", currency: p.currency, converted: true }}
                    >
                      <Amount value={sum} currency={p.currency} converted />
                    </SelectedSum>
                  </td>
                  <td colSpan={2} />
                  <td className={`${td} text-center`}>
                    <SelectedSum column="mood" format={{ kind: "mood" }} />
                  </td>
                  <td className={td} />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </SelectionProvider>
      <Pagination
        page={page}
        pageSize={size}
        total={rows.length}
        params={{ ...filters, sort: str(sp.sort) }}
      />
    </>
  );
}
