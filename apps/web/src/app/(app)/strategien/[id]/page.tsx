import Link from "next/link";
import { notFound } from "next/navigation";
import { MarkdownText } from "@/components/markdown";
import { AssignForm, SinceField, StrategyPicker } from "@/components/strategy-inputs";
import {
  Amount,
  Hint,
  OptionStatsBadges,
  Panel,
  Pct,
  QuantityPill,
  rowClass,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { type FundQuote, loadFundQuotes } from "@/lib/index-level";
import { getPortfolio, type Portfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import {
  assignmentKey,
  campaignsOfStrategy,
  type StrategyBook,
  summarizeStrategy,
} from "@/lib/strategies";
import { loadStrategies, loadStrategy } from "@/lib/strategies-db";
import { legTotals, positionHref, today } from "@/lib/view-helpers";
import { DeleteStrategyForm, StrategyForm } from "../forms";
import { PROFIT_HINT, SINCE_HINT, YIELD_HINT } from "../hints";
import { GridSection } from "./grid-section";
import { HedgeTable, MonthTable } from "./tables";

export const dynamic = "force-dynamic";

/** Eine Strategie: Kennzahlen, zugeordnete Basiswerte je Depot und Dokumentation. */
export default async function StrategyPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  const { id } = await params;
  const [strategy, book, p, quotes] = await Promise.all([
    loadStrategy(session.user.id, id),
    loadStrategies(session.user.id),
    getPortfolio(session.user.id),
    loadFundQuotes(),
  ]);
  if (!strategy) notFound();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="font-display text-lg font-semibold">{strategy.name}</h1>
        {strategy.docUrl ? (
          <a
            href={strategy.docUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-gold-text hover:text-gold"
          >
            Dokument öffnen ↗
          </a>
        ) : null}
        <Link href="/strategien" className="ml-auto text-xs text-muted hover:text-ink">
          ‹ alle Strategien
        </Link>
      </div>
      {strategy.summary ? <p className="mb-4 text-sm text-muted">{strategy.summary}</p> : null}
      {p ? <Results p={p} book={book} strategyId={strategy.id} quotes={quotes} /> : null}
      <Panel className="mt-6">
        <h2 className="mb-3 font-display text-sm font-semibold">Dokumentation</h2>
        <div data-testid="strategy-documentation">
          {strategy.documentation ? (
            <MarkdownText text={strategy.documentation} />
          ) : (
            <p className="text-sm text-muted">Noch keine Dokumentation.</p>
          )}
        </div>
      </Panel>
      <div className="mt-6 space-y-3 print:hidden">
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">
            Strategie bearbeiten
          </summary>
          <div className="mt-3 rounded border border-border bg-panel p-4">
            <StrategyForm strategy={strategy} />
          </div>
        </details>
        <DeleteStrategyForm id={strategy.id} />
      </div>
    </>
  );
}

function Results({
  p,
  book,
  strategyId,
  quotes,
}: {
  p: Portfolio;
  book: StrategyBook;
  strategyId: string;
  quotes: ReadonlyMap<string, FundQuote>;
}) {
  const t = today();
  const ccy = p.currency;
  const campaigns = campaignsOfStrategy(p, book, strategyId);
  const sum = summarizeStrategy(p, campaigns, t);
  const accountName = new Map(p.selection.accounts.map((a) => [a.ibkrAccountId, a.name]));
  const strategies = book.strategies.map(({ id, name }) => ({ id, name }));
  const assigned = [...book.assignments.values()]
    .filter((a) => a.strategyId === strategyId && p.ibkrIds.has(a.ibkrAccountId))
    .map((a) => {
      const own = campaigns.filter(
        (c) => c.accountId === a.ibkrAccountId && c.underlyingKey === a.underlyingKey,
      );
      return { a, own, sum: summarizeStrategy(p, own, t) };
    })
    .sort(
      (x, y) =>
        x.a.symbol.localeCompare(y.a.symbol, "de") ||
        x.a.ibkrAccountId.localeCompare(y.a.ibkrAccountId),
    );

  // Alle gehandelten Basiswerte der Ansicht ohne Strategie, offene zuerst.
  const free = new Map<
    string,
    { ibkrAccountId: string; underlyingKey: string; symbol: string; open: boolean }
  >();
  for (const c of p.analysis.campaigns) {
    const key = assignmentKey(c.accountId, c.underlyingKey);
    if (!p.ibkrIds.has(c.accountId) || book.assignments.has(key)) continue;
    free.set(key, {
      ibkrAccountId: c.accountId,
      underlyingKey: c.underlyingKey,
      symbol: c.symbol,
      open: c.status === "open" || (free.get(key)?.open ?? false),
    });
  }
  const options = [...free.values()]
    .sort((a, b) => Number(b.open) - Number(a.open) || a.symbol.localeCompare(b.symbol, "de"))
    .map(({ open, ...o }) => ({
      ...o,
      label: `${o.symbol} · ${accountName.get(o.ibkrAccountId) ?? o.ibkrAccountId}${open ? "" : " (abgeschlossen)"}`,
    }));

  const kpis = [
    {
      label: "Kampagnen offen / abgeschlossen",
      value: `${sum.open} / ${sum.closed}`,
    },
    {
      label: "Σ Cashflow",
      value: <Amount value={sum.cashflow.total} currency={ccy} />,
    },
    {
      label: "davon Optionen",
      value: <Amount value={sum.cashflow.options} currency={ccy} />,
    },
    {
      label: "Profit",
      hint: PROFIT_HINT,
      value: (
        <>
          <Amount value={sum.profit} currency={ccy} />
          {sum.incomplete ? (
            <span
              className="ml-1 text-warning"
              title="Unvollständig: Kurse oder Wechselkurse fehlen"
            >
              ⚠
            </span>
          ) : null}
        </>
      ),
    },
    {
      label: `Netto-Prämien ${sum.year}`,
      value: <Amount value={sum.yearPremium} currency={ccy} />,
    },
    {
      label: "Cashflowrendite",
      hint: YIELD_HINT,
      value: <Pct value={sum.cashflowYield} />,
    },
    {
      label: "Einstand Aktien",
      value: <Amount value={sum.stockCost} currency={ccy} dash />,
    },
    {
      label: "zusätzlicher Kapitalbedarf",
      value: <Amount value={sum.bound} currency={ccy} digits={0} dash />,
    },
  ];
  const right = `${th} text-right`;
  return (
    <>
      <dl
        className="mb-4 grid grid-cols-2 gap-x-6 gap-y-3 rounded border border-border bg-panel p-4 text-sm md:grid-cols-4"
        data-testid="strategy-kpis"
      >
        {kpis.map((k) => (
          <div key={k.label}>
            <dt className="text-xs text-muted">
              {k.label}
              {k.hint ? <Hint text={k.hint} /> : null}
            </dt>
            <dd className="font-semibold">{k.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold">
          Basiswerte <span className="font-normal text-muted">({p.selection.label})</span>
        </h2>
        <AssignForm strategyId={strategyId} options={options} />
      </div>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="strategy-positions">
          <thead>
            <tr>
              <th className={th}>Symbol</th>
              <th className={th}>Depot</th>
              <th className={th}>Bestand</th>
              <th className={th}>
                gilt ab
                <Hint text={SINCE_HINT} />
              </th>
              <th className={right}>Kampagnen offen / abgeschlossen</th>
              <th className={right}>Σ Cashflow / Optionen / Aktien</th>
              <th className={right}>Profit</th>
              <th className={right}>Netto-Prämien {sum.year}</th>
              <th className={right}>Cashflowrendite</th>
              <th className={th}>Optionsstatistik</th>
              <th className={th}>Strategie</th>
            </tr>
          </thead>
          <tbody>
            {assigned.length === 0 ? (
              <tr>
                <td colSpan={11} className={`${td} py-4 text-center text-muted`}>
                  In dieser Ansicht ist noch kein Basiswert zugeordnet.
                </td>
              </tr>
            ) : null}
            {assigned.map(({ a, own, sum: s }) => {
              const target = {
                ibkrAccountId: a.ibkrAccountId,
                underlyingKey: a.underlyingKey,
                symbol: a.symbol,
              };
              return (
                <tr key={assignmentKey(a.ibkrAccountId, a.underlyingKey)} className={rowClass}>
                  <td className={td}>
                    <Link className="text-info" href={positionHref(a.underlyingKey)}>
                      {a.symbol}
                    </Link>
                  </td>
                  <td className={td}>{accountName.get(a.ibkrAccountId) ?? a.ibkrAccountId}</td>
                  <td className={td}>
                    <span className="inline-flex gap-1">
                      {own
                        .filter((c) => c.status === "open")
                        .flatMap((c) =>
                          legTotals(c).map((l) => (
                            <QuantityPill
                              key={`${c.id}|${l.putCall ?? "S"}`}
                              quantity={l.qty}
                              putCall={l.putCall}
                            />
                          )),
                        )}
                    </span>
                  </td>
                  <td className={td}>
                    <SinceField target={target} strategyId={strategyId} initial={a.since} />
                  </td>
                  <td className={`${td} text-right`}>
                    {s.open} / {s.closed}
                  </td>
                  <td className={`${td} text-right`}>
                    <Amount value={s.cashflow.total} currency={ccy} /> /{" "}
                    <Amount value={s.cashflow.options} currency={ccy} /> /{" "}
                    <Amount value={s.cashflow.stocks} currency={ccy} />
                  </td>
                  <td className={`${td} text-right`}>
                    <Amount value={s.profit} currency={ccy} />
                  </td>
                  <td className={`${td} text-right`}>
                    <Amount value={s.yearPremium} currency={ccy} />
                  </td>
                  <td className={`${td} text-right`}>
                    <Pct value={s.cashflowYield} />
                  </td>
                  <td className={td}>
                    <OptionStatsBadges stats={s.optionStats} />
                  </td>
                  <td className={td}>
                    <StrategyPicker target={target} strategies={strategies} initial={strategyId} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <GridSection
        p={p}
        book={book}
        strategyId={strategyId}
        quotes={quotes}
        positions={assigned.map(({ a, own }) => ({
          ...a,
          accountName: accountName.get(a.ibkrAccountId) ?? a.ibkrAccountId,
          campaigns: own,
        }))}
      />
      <HedgeTable p={p} campaigns={campaigns} accountName={accountName} />
      <MonthTable p={p} campaigns={campaigns} />
    </>
  );
}
