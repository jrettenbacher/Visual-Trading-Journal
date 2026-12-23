import { type Campaign, Decimal, daysBetween, gridPlan } from "@vtj/core";
import type { ReactNode } from "react";
import { Amount, Hint, Pct, rowClass, tableClass, td, th } from "@/components/ui";
import { fmtDate, fmtNumber, fmtPercent } from "@/lib/format";
import {
  bySeverity,
  type Finding,
  type GridPlan,
  gridAt,
  gridHistory,
  gridStatus,
} from "@/lib/grid-check";
import { type FundQuote, indexLevelOf } from "@/lib/index-level";
import type { Portfolio } from "@/lib/portfolio";
import { gridKey, type StrategyAssignment, type StrategyBook } from "@/lib/strategies";
import { marks, today, ZERO } from "@/lib/view-helpers";
import { GridForm, type GridFormValues, type GridTarget, RemoveGridButton } from "../forms";
import { GRID_CHECK_HINT, GRID_HINT, REMAINING_HINT } from "../hints";

interface Position extends StrategyAssignment {
  accountName: string;
  campaigns: Campaign[];
}

/** Kurs des Basiswerts: IBKR-Bericht (auch aus einem anderen Depot), Fondskurs oder Indexnäherung. */
function priceOf(p: Portfolio, a: Position, quotes: ReadonlyMap<string, FundQuote>) {
  const reported = marks(p);
  const mark =
    reported.get(`${a.ibkrAccountId}|${a.underlyingKey}`) ??
    [...p.ibkrIds].map((id) => reported.get(`${id}|${a.underlyingKey}`)).find((m) => m);
  return (
    mark?.price ?? quotes.get(a.symbol)?.price ?? indexLevelOf(a.symbol, quotes)?.value ?? null
  );
}

function evaluate(
  p: Portfolio,
  a: Position,
  grids: readonly GridPlan[],
  grid: GridPlan,
  price: Decimal | null,
) {
  const t = today();
  const campaigns = [...a.campaigns].sort((x, y) => x.firstDate.localeCompare(y.firstDate));
  const keys = new Set(campaigns.flatMap((c) => c.executionKeys));
  const own = (x: { accountId: string }) => x.accountId === a.ibkrAccountId;
  const executions = [...p.input.executions, ...p.analysis.syntheticExpiries].filter(
    (e) => own(e) && keys.has(e.key),
  );
  const first = campaigns[0];
  const history = gridHistory({
    executions,
    splits: (p.input.splits ?? []).filter(
      (s) =>
        own(s) &&
        s.instrument.conid === a.underlyingKey &&
        first != null &&
        s.date >= first.firstDate,
    ),
    carriedIn: first?.carriedIn,
    grids,
    lotMethod: p.selection.accounts.find((x) => x.ibkrAccountId === a.ibkrAccountId)?.lotMethod,
    today: t,
  });
  const status = gridStatus({
    grid,
    open: campaigns.find((c) => c.status === "open") ?? null,
    stockLots: p.analysis.fifo.openLots.filter(
      (l) => own(l) && l.instrument.conid === a.underlyingKey,
    ),
    price,
    history,
    today: t,
  });
  const realized = p.analysis.fifo.closings
    .filter((c) => own(c) && keys.has(c.closeKey) && c.closeDate >= grid.startedOn)
    .reduce((s, c) => s.plus(c.realized), ZERO);
  const days = Math.max(1, daysBetween(grid.startedOn, t));
  const capital = status.rows.at(-1)?.cumulative ?? ZERO;
  return {
    status,
    history,
    realized,
    capital,
    // Unter einem Monat sagt eine Hochrechnung nichts aus.
    annual: days >= 30 ? realized.div(capital).times(365).div(days) : null,
  };
}

/** Grid-Pläne der zugeordneten Basiswerte mit Regelprüfung und Eingabe. */
export function GridSection({
  p,
  book,
  strategyId,
  positions,
  quotes,
}: {
  p: Portfolio;
  book: StrategyBook;
  strategyId: string;
  positions: Position[];
  quotes: ReadonlyMap<string, FundQuote>;
}) {
  if (positions.length === 0) return null;
  const t = today();
  const items = positions.map((a) => {
    const grids = book.grids.get(gridKey(strategyId, a.ibkrAccountId, a.underlyingKey)) ?? [];
    const grid = gridAt(grids, t);
    const price = priceOf(p, a, quotes);
    return { a, grids, grid, price, result: grid ? evaluate(p, a, grids, grid, price) : null };
  });
  return (
    <section className="mt-6" data-testid="strategy-grids">
      <h2 className="mb-2 font-display text-sm font-semibold">
        Grid-Pläne
        <Hint text={GRID_HINT} />
      </h2>
      <CapitalWarnings p={p} items={items} />
      <div className="space-y-4">
        {items.map(({ a, grids, grid, price, result }) => {
          const target: GridTarget = {
            strategyId,
            ibkrAccountId: a.ibkrAccountId,
            underlyingKey: a.underlyingKey,
            symbol: a.symbol,
          };
          return (
            <div
              key={`${a.ibkrAccountId}|${a.underlyingKey}`}
              className="rounded border border-border bg-panel p-4"
              data-testid={`grid-${a.symbol}`}
            >
              <h3 className="text-sm font-semibold">
                {a.symbol} <span className="font-normal text-muted">· {a.accountName}</span>
              </h3>
              {grid && result ? (
                <GridView a={a} grid={grid} price={price} result={result} />
              ) : (
                <p className="mt-1 text-xs text-muted">
                  Noch kein Plan. Mit Startpreis, Abstand und Levelzahl zeigt die Seite
                  Kapitalbedarf, Breakeven je Level und Abweichungen von den Regeln.
                </p>
              )}
              <details className="mt-3 text-sm print:hidden">
                <summary className="cursor-pointer text-xs text-muted hover:text-ink">
                  {grids.length > 0 ? "Plan ändern oder neu beginnen" : "Plan anlegen"}
                </summary>
                <div className="mt-3 space-y-3">
                  <GridForm
                    key={grid?.startedOn ?? "neu"}
                    target={target}
                    initial={formValues(grid, a, price, t)}
                  />
                  {grids.length > 0 ? <GridList target={target} grids={grids} /> : null}
                </div>
              </details>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function formValues(
  grid: GridPlan | null,
  a: Position,
  price: Decimal | null,
  t: string,
): GridFormValues {
  const text = (v: Decimal) => v.toFixed().replace(".", ",");
  if (grid) {
    return {
      startedOn: grid.startedOn,
      initial: text(grid.initial),
      step: text(grid.step.times(100)),
      levels: String(grid.levels),
      contracts: String(grid.contractsPerLevel),
      note: grid.note ?? "",
    };
  }
  const open = a.campaigns.find((c) => c.status === "open");
  return {
    startedOn: open?.firstDate ?? t,
    initial: price && !open ? text(price.toDecimalPlaces(2)) : "",
    step: "5",
    levels: "9",
    contracts: "1",
    note: "",
  };
}

type Evaluated = ReturnType<typeof evaluate>;

/** Reicht der Barbestand je Depot für alle offenen Level seiner Pläne? */
function CapitalWarnings({
  p,
  items,
}: {
  p: Portfolio;
  items: { a: Position; result: Evaluated | null }[];
}) {
  const short = p.selection.accounts.filter((account) => {
    const id = account.ibkrAccountId;
    const nav = p.input.navs
      .filter((n) => n.accountId === id)
      .reduce<Portfolio["input"]["navs"][number] | null>(
        (last, n) => (!last || n.date > last.date ? n : last),
        null,
      );
    if (!nav?.cash) return false;
    let need = new Decimal(0);
    for (const { a, result } of items) {
      const currency = a.campaigns.at(-1)?.currency;
      if (a.ibkrAccountId !== id || !result || !currency) continue;
      try {
        need = need.plus(
          p.fx.apply(result.status.remaining, currency, account.baseCurrency, nav.date),
        );
      } catch {
        return false;
      }
    }
    return need.gt(nav.cash);
  });
  if (short.length === 0) return null;
  return (
    <p className="mb-3 text-xs text-warning" data-testid="grid-capital">
      {short.map((a) => a.name).join(", ")}: Der Barbestand deckt die noch offenen Level aller Pläne
      nicht. Geldmarktanlagen wie T-Bills zählen hier nicht mit.
    </p>
  );
}

const TONE = { critical: "text-loss", warning: "text-warning", info: "text-info" } as const;
const LABEL = { critical: "Kritisch", warning: "Warnung", info: "Hinweis" } as const;

function Findings({ items }: { items: Finding[] }) {
  return (
    <ul className="space-y-1 text-xs">
      {items.map((f) => (
        <li key={`${f.date}|${f.text}`} className="flex gap-2">
          <span className={`w-16 shrink-0 font-semibold ${TONE[f.severity]}`}>
            {LABEL[f.severity]}
          </span>
          <span>
            {f.date ? <span className="text-muted">{fmtDate(f.date)}: </span> : null}
            {f.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function GridView({
  a,
  grid,
  price,
  result,
}: {
  a: Position;
  grid: GridPlan;
  price: Decimal | null;
  result: Evaluated;
}) {
  const { status, history, realized, capital, annual } = result;
  const ccy = a.campaigns.at(-1)?.currency ?? "USD";
  const right = `${th} text-right`;
  const num = `${td} text-right`;
  const last = status.rows.at(-1);
  // Trennlinie zwischen den Leveln über und unter dem Kurs
  const below = price ? status.rows.findIndex((r) => r.price.lt(price)) : -1;
  const kpis: { label: string; hint?: string; value: ReactNode }[] = [
    { label: "Kurs", value: price ? fmtNumber(price) : "-" },
    { label: "Breakeven", value: status.breakeven ? fmtNumber(status.breakeven) : "-" },
    {
      label: "Nächstes Level",
      value: status.next ? `${status.next.level} bei ${fmtNumber(status.next.price)}` : "keines",
    },
    {
      label: "Long Puts / Kontrakte",
      value: `${fmtNumber(status.hedges, 0)} / ${fmtNumber(status.contracts, 0)}`,
    },
    {
      label: "Kapital bis zum letzten Level",
      value: <Amount value={capital} currency={ccy} digits={0} />,
    },
    {
      label: "davon noch nötig",
      hint: REMAINING_HINT,
      value: <Amount value={status.remaining} currency={ccy} digits={0} />,
    },
    { label: "Realisiert seit Beginn", value: <Amount value={realized} currency={ccy} /> },
    {
      label: "aufs Jahr, je Kapital",
      hint: "Realisiertes Ergebnis geteilt durch das Kapital bis zum letzten Level, auf 365 Tage gerechnet. Erst ab 30 Tagen Laufzeit.",
      value: <Pct value={annual} />,
    },
  ];
  return (
    <>
      <p className="mt-1 text-xs text-muted">
        Seit {fmtDate(grid.startedOn)}: {fmtNumber(grid.initial)} mit {fmtPercent(grid.step, 1)}{" "}
        Abstand, {grid.levels} Level darunter bis {last ? fmtNumber(last.price) : "-"} (deckt{" "}
        {last ? fmtPercent(last.drop, 0) : "-"} Rückgang), {grid.contractsPerLevel} Kontrakt(e) je
        Level
        {grid.note ? `. ${grid.note}` : ""}
      </p>
      <dl className="my-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">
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
      {status.findings.length > 0 ? (
        <div className="mb-3" data-testid="grid-findings">
          <Findings items={[...status.findings].sort(bySeverity)} />
        </div>
      ) : null}
      {history.findings.length > 0 ? (
        <details className="mb-3 text-xs" data-testid="grid-history" open>
          <summary className="cursor-pointer text-muted hover:text-ink">
            Abweichungen vom Plan ({history.findings.length})
            <Hint text={GRID_CHECK_HINT} />
          </summary>
          <div className="mt-2 max-h-60 overflow-y-auto">
            <Findings items={history.findings.toReversed()} />
          </div>
        </details>
      ) : null}
      <div className="overflow-x-auto">
        <table className={tableClass} data-testid="grid-table">
          <thead>
            <tr>
              <th className={right}>Level</th>
              <th className={right}>Kurs</th>
              <th className={right}>Rückgang</th>
              <th className={right}>Kapital</th>
              <th className={right}>Σ Kapital</th>
              <th className={right}>Breakeven</th>
              <th className={right}>bis Breakeven</th>
              <th className={th}>Stand</th>
            </tr>
          </thead>
          <tbody>
            {status.rows.map((r, i) => (
              <tr
                key={r.level}
                className={`${rowClass} ${i === below ? "border-t-2 border-t-gold" : ""}`}
              >
                <td className={num}>{r.level}</td>
                <td className={num}>{fmtNumber(r.price)}</td>
                <td className={num}>{fmtPercent(r.drop, 1)}</td>
                <td className={num}>
                  <Amount value={r.capital} currency={ccy} digits={0} />
                </td>
                <td className={num}>
                  <Amount value={r.cumulative} currency={ccy} digits={0} />
                </td>
                <td className={num}>{fmtNumber(r.breakeven)}</td>
                <td className={num}>{fmtPercent(r.distance, 1)}</td>
                <td className={`${td} whitespace-nowrap`}>
                  {[
                    r.shares.gt(0) ? `${fmtNumber(r.shares, 0)} Aktien` : null,
                    r.shortPuts.gt(0) ? `${fmtNumber(r.shortPuts, 0)} Short Put(s)` : null,
                    r.next ? "nächstes Level" : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function GridList({ target, grids }: { target: GridTarget; grids: readonly GridPlan[] }) {
  return (
    <ul className="space-y-1 text-xs text-muted">
      {grids.toReversed().map((g) => (
        <li key={g.startedOn} className="flex flex-wrap items-center gap-x-3">
          <span>
            ab {fmtDate(g.startedOn)}: {fmtNumber(g.initial)}, {fmtPercent(g.step, 1)}, {g.levels}{" "}
            Level bis {fmtNumber(gridPlan(g).at(-1)?.price ?? g.initial)}
            {g.note ? `, ${g.note}` : ""}
          </span>
          <RemoveGridButton target={target} startedOn={g.startedOn} />
        </li>
      ))}
    </ul>
  );
}
