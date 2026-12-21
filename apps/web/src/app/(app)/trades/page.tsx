import { FilterBar } from "@/components/filter-bar";
import { OrderTable } from "@/components/order-table";
import { EmptyState, ExportLink, Pagination, pageParams, str } from "@/components/ui";
import { MOOD_FILTERS } from "@/lib/journal";
import { loadJournal } from "@/lib/journal-db";
import { COMMENT_FILTERS, filterTradeItems, KIND_FILTERS } from "@/lib/journal-views";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { applySort, ORDER_DEFAULT, orderColumns, parseSort } from "@/lib/sorting";
import { today } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

export default async function TradesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const filters = {
    q: str(sp.q),
    stimmung: str(sp.stimmung),
    kommentar: str(sp.kommentar),
    art: str(sp.art),
  };
  const { page, size } = pageParams(sp, 50);
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
  ]);
  const header = (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
      <h1 className="font-display text-lg font-semibold">Trades</h1>
      <div className="flex flex-wrap items-center gap-2">
        <FilterBar
          q={filters.q}
          selects={[
            {
              name: "art",
              label: "Art",
              value: filters.art,
              options: KIND_FILTERS,
            },
            {
              name: "stimmung",
              label: "Stimmung",
              value: filters.stimmung,
              options: MOOD_FILTERS,
            },
            {
              name: "kommentar",
              label: "Kommentar",
              value: filters.kommentar,
              options: COMMENT_FILTERS,
            },
          ]}
        />
        {p ? <ExportLink view="trades" params={{ ...filters, sort: str(sp.sort) }} /> : null}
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
  const columns = orderColumns(p, journal);
  const sort = parseSort(str(sp.sort), columns, ORDER_DEFAULT);
  const orders = applySort(filterTradeItems(p, journal, filters), sort, columns);
  const pageRows = orders.slice((page - 1) * size, page * size);
  const params = { ...filters, sort: str(sp.sort), size: str(sp.size) };
  return (
    <>
      {header}
      <OrderTable
        orders={pageRows}
        portfolio={p}
        today={today()}
        journal={journal}
        sort={{ state: sort, param: "sort", params }}
      />
      <Pagination
        page={page}
        pageSize={size}
        total={orders.length}
        params={{ ...filters, sort: str(sp.sort) }}
        sizes={[25, 50, 100, 250]}
      />
    </>
  );
}
