import { instrumentLabel, OrderTable } from "@/components/order-table";
import { EmptyState, Pagination, pageParams, SearchForm, str } from "@/components/ui";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { matches, today } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

export default async function TradesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const sp = await searchParams;
  const q = str(sp.q);
  const { page, size } = pageParams(sp, 50);
  const p = await getPortfolio(session.user.id);
  const header = (
    <div className="mb-3 flex items-center justify-between">
      <h1 className="text-lg font-semibold">Trades</h1>
      <SearchForm q={q} />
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
  const orders = p.analysis.orders.filter(
    (o) =>
      p.ibkrIds.has(o.accountId) &&
      o.instrument.assetCategory !== "CASH" &&
      matches(q, o.instrument.symbol, o.instrument.underlyingSymbol, instrumentLabel(o)),
  );
  const pageRows = orders.slice((page - 1) * size, page * size);
  return (
    <>
      {header}
      <OrderTable orders={pageRows} portfolio={p} today={today()} />
      <Pagination
        page={page}
        pageSize={size}
        total={orders.length}
        params={{ q }}
        sizes={[25, 50, 100, 250]}
      />
    </>
  );
}
