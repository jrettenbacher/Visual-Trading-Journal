import Link from "next/link";
import {
  Amount,
  EmptyState,
  Hint,
  OptionStatsBadges,
  Pct,
  rowClass,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { campaignsOfStrategy, summarizeStrategy } from "@/lib/strategies";
import { loadStrategies } from "@/lib/strategies-db";
import { today } from "@/lib/view-helpers";
import { StrategyForm } from "./forms";
import { PROFIT_HINT, YIELD_HINT } from "./hints";

export const dynamic = "force-dynamic";

/** Alle Strategien mit ihrem Ergebnis in den gewählten Depots. */
export default async function StrategiesPage() {
  const session = await requireUser();
  const [p, book] = await Promise.all([
    getPortfolio(session.user.id),
    loadStrategies(session.user.id),
  ]);
  const t = today();
  const right = `${th} text-right`;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-baseline gap-3">
        <h1 className="font-display text-lg font-semibold">Strategien</h1>
        {p ? <span className="text-xs text-muted">Ergebnisse: {p.selection.label}</span> : null}
      </div>
      {book.strategies.length === 0 ? (
        <EmptyState>
          Noch keine Strategie. Lege unten die erste an und ordne ihr danach Basiswerte aus deinen
          Depots zu.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded border border-border bg-panel">
          <table className={tableClass} data-testid="strategies">
            <thead>
              <tr>
                <th className={th}>Strategie</th>
                <th className={right}>Depots</th>
                <th className={right}>Kampagnen offen / abgeschlossen</th>
                <th className={right}>Σ Cashflow</th>
                <th className={right}>
                  Profit
                  <Hint text={PROFIT_HINT} />
                </th>
                <th className={right}>Einstand Aktien</th>
                <th className={right}>Kapitalbedarf</th>
                <th className={right}>
                  Cashflowrendite
                  <Hint text={YIELD_HINT} />
                </th>
                <th className={th}>Optionsstatistik</th>
              </tr>
            </thead>
            <tbody>
              {book.strategies.map((s) => {
                const sum = p
                  ? summarizeStrategy(p, campaignsOfStrategy(p, book, s.id), t)
                  : undefined;
                const ccy = p?.currency ?? "EUR";
                return (
                  <tr key={s.id} className={rowClass}>
                    <td className={`${td} min-w-56`}>
                      <Link className="font-semibold text-info" href={`/strategien/${s.id}`}>
                        {s.name}
                      </Link>
                      {s.summary ? (
                        <span className="block max-w-md text-muted">{s.summary}</span>
                      ) : null}
                    </td>
                    <td className={`${td} text-right`}>{sum?.accountIds.length ?? 0}</td>
                    <td className={`${td} text-right`}>
                      {sum?.open ?? 0} / {sum?.closed ?? 0}
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={sum?.cashflow.total} currency={ccy} />
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={sum?.profit} currency={ccy} />
                      {sum?.incomplete ? <Incomplete /> : null}
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={sum?.stockCost} currency={ccy} digits={0} dash />
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={sum?.bound} currency={ccy} digits={0} dash />
                    </td>
                    <td className={`${td} text-right`}>
                      <Pct value={sum?.cashflowYield} />
                    </td>
                    <td className={td}>
                      <OptionStatsBadges stats={sum?.optionStats ?? []} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <details
        className="mt-6 rounded border border-border bg-panel p-4 print:hidden"
        open={book.strategies.length === 0}
      >
        <summary className="cursor-pointer font-display text-sm font-semibold">
          Neue Strategie
        </summary>
        <div className="mt-4">
          <StrategyForm />
        </div>
      </details>
    </>
  );
}

function Incomplete() {
  return (
    <span className="ml-1 text-warning" title="Unvollständig: Kurse oder Wechselkurse fehlen">
      ⚠
    </span>
  );
}
