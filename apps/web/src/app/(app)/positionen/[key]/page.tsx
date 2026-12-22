import { type Campaign, type CampaignStep, campaignSteps, type OrderRow } from "@vtj/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type CampaignStartOption, OrderTable } from "@/components/order-table";
import {
  Amount,
  EmptyState,
  EstimatedLevel,
  InstrumentPill,
  OptionStatsBadges,
  Pct,
  Pill,
  QuantityPill,
  str,
  Tabs,
} from "@/components/ui";
import { fmtDaysUntil, fmtShortDate } from "@/lib/format";
import { indexLevelOf, loadFundQuotes } from "@/lib/index-level";
import { loadJournal } from "@/lib/journal-db";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { applySort, ORDER_DEFAULT, orderColumns, parseSort } from "@/lib/sorting";
import { legTotals, markOf, positionHref, today, toOptionStats } from "@/lib/view-helpers";
import { POSITION_TABS } from "../tabs";

export const dynamic = "force-dynamic";

/**
 * Detailseite einer Position: alle Kampagnen eines Basiswerts in den
 * gewählten Depots, je Kampagne die Trades mit laufenden Summen (Bestand,
 * Σ Cashflow, effektiver Einstiegspreis nach jeder Order). Im Zeilenmenü
 * lässt sich bei einer Order eine neue Kampagne beginnen.
 */
export default async function PositionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const { key: rawKey } = await params;
  const key = decodeURIComponent(rawKey);
  const sp = await searchParams;
  const [p, journal, quotes] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
    loadFundQuotes(),
  ]);
  if (!p) {
    return (
      <>
        <Tabs items={POSITION_TABS} active="" />
        <EmptyState>Noch kein Depot verbunden.</EmptyState>
      </>
    );
  }
  const campaigns = p.analysis.campaigns
    .filter((c) => c.underlyingKey === key && p.ibkrIds.has(c.accountId))
    .sort((a, b) => (a.firstDateTime < b.firstDateTime ? 1 : -1));
  const newest = campaigns[0];
  if (!newest) notFound();

  const t = today();
  const symbol = newest.symbol;
  const href = positionHref(key);
  const tabs = [...POSITION_TABS, { href, label: symbol }];
  const accountName = new Map(p.selection.accounts.map((a) => [a.ibkrAccountId, a.name]));

  const columns = orderColumns(p, journal);
  const sort = parseSort(str(sp.sort), columns, ORDER_DEFAULT);
  const executions = [...p.input.executions, ...p.analysis.syntheticExpiries];
  const accounts = new Set(campaigns.map((c) => c.accountId));
  const ordersByAccount = new Map<string, OrderRow[]>();
  for (const o of p.analysis.orders) {
    if (!accounts.has(o.accountId)) continue;
    const list = ordersByAccount.get(o.accountId);
    if (list) list.push(o);
    else ordersByAccount.set(o.accountId, [o]);
  }

  const mark = campaigns.map((c) => (c.status === "open" ? markOf(p, c) : undefined)).find(Boolean);
  const level =
    !mark && campaigns.some((c) => c.status === "open") ? indexLevelOf(symbol, quotes) : null;

  return (
    <>
      <Tabs items={tabs} active={href} />
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <InstrumentPill assetCategory="STK" putCall={null} />
          <span data-testid="position-symbol">{symbol}</span>
          {mark ? (
            <span className="text-muted">
              / <Amount value={mark.price} currency={newest.currency} colored={false} />
            </span>
          ) : level ? (
            <span className="text-muted">
              / <EstimatedLevel level={level} />
            </span>
          ) : null}
        </h2>
        <span className="text-xs text-muted">
          {campaigns.length} {campaigns.length === 1 ? "Kampagne" : "Kampagnen"}
        </span>
        <Link
          href="/positionen"
          className="ml-auto text-xs text-muted hover:text-ink"
          aria-label="Detailansicht schließen"
        >
          ✕ schließen
        </Link>
      </div>
      <div className="space-y-6">
        {campaigns.map((c) => {
          const orders = campaignOrders(c, ordersByAccount.get(c.accountId) ?? []);
          const steps = campaignSteps({
            campaign: c,
            executions,
            transfers: p.input.positionTransfers,
            splits: p.input.splits,
            fifo: p.analysis.fifo,
          });
          const { running, menu } = perOrder(c, orders, steps);
          return (
            <section key={c.id} data-testid="campaign">
              <CampaignHeader
                c={c}
                today={t}
                account={accounts.size > 1 ? accountName.get(c.accountId) : undefined}
              />
              <OrderTable
                orders={applySort(orders, sort, columns)}
                portfolio={p}
                today={t}
                journal={journal}
                sort={{ state: sort, param: "sort", params: { sort: str(sp.sort) } }}
                running={running}
                startMenu={menu}
                testId="campaign-orders"
              />
            </section>
          );
        })}
      </div>
    </>
  );
}

/** Orders einer Kampagne: mindestens eine Ausführung gehört zur Kampagne. */
function campaignOrders(c: Campaign, orders: OrderRow[]): OrderRow[] {
  const keys = new Set(c.executionKeys);
  return orders.filter((o) => o.executions.some((e) => keys.has(e.key)));
}

/** Laufende Summen und Menüeinträge je Order. */
function perOrder(c: Campaign, orders: OrderRow[], steps: Map<string, CampaignStep>) {
  const index = new Map(c.executionKeys.map((k, i) => [k, i]));
  const running = new Map<string, CampaignStep>();
  const menu = new Map<string, CampaignStartOption>();
  let firstOrder: string | null = null;
  let firstIndex = Number.POSITIVE_INFINITY;
  const firstExec = new Map<string, string>();
  for (const o of orders) {
    const own = o.executions
      .map((e) => ({ key: e.key, i: index.get(e.key) }))
      .filter((x): x is { key: string; i: number } => x.i != null)
      .sort((a, b) => a.i - b.i);
    const first = own[0];
    const last = own.at(-1);
    if (!first || !last) continue;
    const step = steps.get(last.key);
    if (step) running.set(o.key, step);
    firstExec.set(o.key, first.key);
    if (first.i < firstIndex) {
      firstIndex = first.i;
      firstOrder = o.key;
    }
  }
  for (const o of orders) {
    const exec = firstExec.get(o.key);
    if (!exec) continue;
    const isFirst = o.key === firstOrder;
    // Die erste Order einer Kampagne beginnt sie ohnehin; nur ein manueller
    // Beginn lässt sich dort wieder aufheben.
    if (isFirst && !c.manualStart) continue;
    menu.set(o.key, { ibkrAccountId: c.accountId, executionKey: exec, active: isFirst });
  }
  return { running, menu };
}

function CampaignHeader({ c, today, account }: { c: Campaign; today: string; account?: string }) {
  const ccy = c.currency;
  const legs = legTotals(c);
  const base = c.investedLong.plus(c.bound);
  const profitPct = c.profit && base.gt(0) ? c.profit.div(base) : null;
  const item = "whitespace-nowrap";
  const label = "text-muted";
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span className="font-display text-sm font-semibold">
        {c.status === "open" ? "Offen" : "Abgeschlossen"} · {fmtShortDate(c.firstDate, today)} –{" "}
        {fmtShortDate(c.lastDate, today)}
      </span>
      {account ? <Pill className="border border-border text-muted">{account}</Pill> : null}
      {c.manualStart ? (
        <Pill
          className="border border-gold/60 text-gold-text"
          title="Manuell begonnen: offene Bestände wurden zum Einstand übernommen"
        >
          neu begonnen
        </Pill>
      ) : null}
      {legs.length ? (
        <span className="inline-flex gap-1">
          {legs.map((l) => (
            <QuantityPill key={l.putCall ?? "S"} quantity={l.qty} putCall={l.putCall} />
          ))}
        </span>
      ) : null}
      {c.status === "open" ? (
        <>
          <span className={item}>
            <span className={label}>Profit: </span>
            <Amount value={c.profit} currency={ccy} /> / <Pct value={profitPct} />
          </span>
          {c.stock.effectiveCost ? (
            <span className={item}>
              <span className={label}>effektiver Einstiegspreis: </span>
              <Amount value={c.stock.effectiveCost} currency={ccy} />
            </span>
          ) : null}
          <span className={item}>
            <span className={label}>zusätzlicher Kapitalbedarf: </span>
            <Amount value={c.bound} currency={ccy} digits={0} />
          </span>
          <span className={item}>
            <span className={label}>investiert: </span>
            <Amount value={c.investedLong.plus(c.investedShort)} currency={ccy} />
          </span>
          {c.nextExpiry ? (
            <span className={item}>
              <span className={label}>nächster Verfall: </span>
              {fmtDaysUntil(c.nextExpiry, today)}
            </span>
          ) : null}
        </>
      ) : (
        <span className={item}>
          <span className={label}>Haltedauer: </span>
          {c.holdingDays} Tage
        </span>
      )}
      <span className={item}>
        <span className={label}>Σ Cashflow: </span>
        <Amount value={c.cashflow.total} currency={ccy} />
      </span>
      <OptionStatsBadges stats={toOptionStats(c.optionStats)} />
    </div>
  );
}
