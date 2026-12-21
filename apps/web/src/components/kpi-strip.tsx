import { headerKpis, isoWeek } from "@vtj/core";
import { fmtMoney, fmtShortDate } from "@/lib/format";
import type { Portfolio } from "@/lib/portfolio";
import { Change } from "./ui";

const MONTH_NAMES = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

/**
 * KPI-Leiste: Depotwert mit Veränderung zum Vortag, dann KW, Monat und Jahr
 * des letzten Stichtags (Veränderung ohne Ein- und Auszahlungen, TWR).
 */
export function KpiStrip({ portfolio, size = "sm" }: { portfolio: Portfolio; size?: "sm" | "md" }) {
  const k = headerKpis(portfolio.series);
  const ccy = portfolio.currency;
  const last = portfolio.series[portfolio.series.length - 1];
  const prev = portfolio.series[portfolio.series.length - 2];
  const dayChange = last && prev ? last.nav.minus(prev.nav).minus(last.flow) : null;
  const text = size === "sm" ? "text-[11px]" : "text-xs";
  if (!k || !last) {
    return <span className={`${text} text-muted`}>Noch keine Depotwerte importiert.</span>;
  }
  const items = [
    {
      label: `Depotwert (NLV vom ${fmtShortDate(k.date, k.date)})`,
      value: fmtMoney(k.nav, ccy, 0),
      change: <Change amount={dayChange} pct={last.return} currency={ccy} />,
    },
    {
      label: `KW ${Number(isoWeek(k.date).slice(6))}`,
      change: <Change amount={k.week?.changeExFlows} pct={k.week?.twr} currency={ccy} />,
    },
    {
      label: MONTH_NAMES[Number(k.date.slice(5, 7)) - 1] ?? "",
      change: <Change amount={k.month?.changeExFlows} pct={k.month?.twr} currency={ccy} />,
    },
    {
      label: k.date.slice(0, 4),
      change: <Change amount={k.year?.changeExFlows} pct={k.year?.twr} currency={ccy} />,
    },
  ];
  return (
    <dl className={`flex flex-wrap gap-x-5 gap-y-1 ${text}`} data-testid="kpi-strip">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-muted">{i.label}</dt>
          <dd>
            {i.value ? (
              <span className="mr-1 font-display font-semibold">
                <span className="amount">{i.value}</span> /
              </span>
            ) : null}
            {i.change}
          </dd>
        </div>
      ))}
    </dl>
  );
}
