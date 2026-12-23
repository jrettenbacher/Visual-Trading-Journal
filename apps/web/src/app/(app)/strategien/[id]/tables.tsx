import { type Campaign, daysBetween, isOption } from "@vtj/core";
import { Amount, Hint, Pct, rowClass, tableClass, td, th } from "@/components/ui";
import { fmtDate, fmtNumber, fmtPercent, fmtPeriod } from "@/lib/format";
import type { Portfolio } from "@/lib/portfolio";
import { type MonthResult, monthlyResults, profitFactor, winRate } from "@/lib/strategies";
import { instrumentLabel, marks, today } from "@/lib/view-helpers";
import { HIT_HINT, MONTH_HINT } from "../hints";

const right = `${th} text-right`;
const num = `${td} text-right`;

/** Offene Long Puts aller Positionen der Strategie, nächster Verfall zuerst. */
export function HedgeTable({
  p,
  campaigns,
  accountName,
}: {
  p: Portfolio;
  campaigns: readonly Campaign[];
  accountName: ReadonlyMap<string, string>;
}) {
  const t = today();
  const quotes = marks(p);
  const rows = campaigns
    .filter((c) => c.status === "open")
    .flatMap((c) =>
      c.legs
        .filter((l) => isOption(l.instrument) && l.instrument.putCall === "P" && l.quantity.gt(0))
        .map((l) => {
          const mark = quotes.get(`${c.accountId}|${l.instrument.conid}`);
          const value = mark ? mark.price.times(l.quantity).times(l.instrument.multiplier) : null;
          const gain = value && l.cost.gt(0) ? value.div(l.cost).minus(1) : null;
          const dte = l.instrument.expiry ? daysBetween(t, l.instrument.expiry) : null;
          return { c, l, value, gain, dte };
        }),
    )
    .sort((a, b) => (a.dte ?? 0) - (b.dte ?? 0));
  if (rows.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-2 font-display text-sm font-semibold">Absicherungen</h2>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="strategy-hedges">
          <thead>
            <tr>
              <th className={th}>Long Put</th>
              <th className={th}>Depot</th>
              <th className={right}>Kontrakte</th>
              <th className={th}>Verfall</th>
              <th className={right}>Kosten</th>
              <th className={right}>Wert</th>
              <th className={right}>Gewinn</th>
              <th className={th}>Hinweis</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, l, value, gain, dte }) => (
              <tr key={`${c.id}|${l.instrument.conid}`} className={rowClass}>
                <td className={td}>{instrumentLabel(l)}</td>
                <td className={td}>{accountName.get(c.accountId) ?? c.accountId}</td>
                <td className={num}>{fmtNumber(l.quantity, 0)}</td>
                <td className={td}>
                  {l.instrument.expiry ? fmtDate(l.instrument.expiry) : "-"}
                  {dte !== null ? <span className="text-muted"> ({dte} Tage)</span> : null}
                </td>
                <td className={num}>
                  <Amount value={l.cost} currency={c.currency} />
                </td>
                <td className={num}>
                  <Amount value={value} currency={c.currency} />
                </td>
                <td className={num}>
                  <Pct value={gain} digits={0} />
                </td>
                <td className={td}>
                  {dte !== null && dte <= 14 ? (
                    <span className="text-warning">läuft bald ab</span>
                  ) : gain?.gte(1) ? (
                    <span className="text-gain">
                      über {gain.gte("1.5") ? 150 : 100} % Gewinn, Schließen prüfen
                    </span>
                  ) : (
                    <span className="text-muted">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Ergebnis je Monat in Anzeigewährung. */
export function MonthTable({ p, campaigns }: { p: Portfolio; campaigns: readonly Campaign[] }) {
  const { months, total, incomplete } = monthlyResults(p, campaigns);
  if (months.length === 0) return null;
  const row = (m: MonthResult, label: string, bold = false) => {
    const rate = winRate(m);
    const factor = profitFactor(m);
    return (
      <tr key={label} className={`${rowClass} ${bold ? "font-semibold" : ""}`}>
        <td className={td}>{label}</td>
        {([m.premium, m.shortOptions, m.longOptions, m.stocks] as const).map((v, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: feste Spalten
          <td key={i} className={num}>
            <Amount value={v} currency={p.currency} dash />
          </td>
        ))}
        <td className={num}>
          {m.wins} / {m.trades}
          {rate ? <span className="text-muted"> ({fmtPercent(rate, 0)})</span> : null}
        </td>
        <td className={num}>{factor ? fmtNumber(factor) : "-"}</td>
      </tr>
    );
  };
  return (
    <section className="mt-6">
      <h2 className="mb-2 font-display text-sm font-semibold">
        Monatsübersicht
        <Hint text={MONTH_HINT} />
        {incomplete ? (
          <span className="ml-1 text-warning" title="Unvollständig: Wechselkurse fehlen">
            ⚠
          </span>
        ) : null}
      </h2>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid="strategy-months">
          <thead>
            <tr>
              <th className={th}>Monat</th>
              <th className={right}>Netto-Prämien</th>
              <th className={right}>Realisiert Short-Optionen</th>
              <th className={right}>Realisiert Long-Optionen</th>
              <th className={right}>Realisiert Aktien</th>
              <th className={right}>
                Gewinner / Trades
                <Hint text={HIT_HINT} />
              </th>
              <th className={right}>Profit Factor</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => row(m, fmtPeriod(m.month)))}
            {months.length > 1 ? row(total, "Gesamt", true) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
