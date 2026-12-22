import { type Grouping, performanceByPeriod, periodReport } from "@vtj/core";
import Link from "next/link";
import { KpiStrip } from "@/components/kpi-strip";
import { HintTh } from "@/components/sort-header";
import { TimeChart, type TimePoint } from "@/components/time-chart";
import {
  Amount,
  EmptyState,
  OptionStatsBadges,
  Panel,
  Pct,
  rowClass,
  str,
  Tabs,
  tableClass,
  td,
  th,
} from "@/components/ui";
import { fmtDate, fmtMoney, fmtPeriod, fmtShortDate } from "@/lib/format";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { lotMethodLabel, toOptionStats } from "@/lib/view-helpers";
import { DEPOT_TABS } from "../depot-tabs";

export const dynamic = "force-dynamic";

const GROUPINGS: { key: Grouping; label: string }[] = [
  { key: "week", label: "Wöchentlich" },
  { key: "month", label: "Monatlich" },
  { key: "year", label: "Jährlich" },
];

const thr = `${th} text-right`;
const tdr = `${td} text-right`;

export default async function PerformancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireUser();
  const g = str((await searchParams).gruppe);
  const grouping: Grouping = GROUPINGS.some((x) => x.key === g) ? (g as Grouping) : "month";
  const p = await getPortfolio(session.user.id);
  const tabs = <Tabs items={DEPOT_TABS} active="/rendite" />;
  if (!p || p.series.length === 0) {
    return (
      <>
        {tabs}
        <EmptyState>
          {p ? "Noch keine Depotwerte importiert." : "Noch kein Depot verbunden."}
        </EmptyState>
      </>
    );
  }
  const ccy = p.currency;
  const rows = periodReport({
    input: p.input,
    fifo: p.analysis.fifo,
    series: p.series,
    ctx: p.ctx,
    grouping,
  });
  // Zeiträume ohne Depotwert (Lücken im NAV-Import) zeigen keine Rendite.
  const navPeriods = new Set(performanceByPeriod(p.series, grouping).map((r) => r.period));
  const lastDate = p.series.at(-1)?.date ?? "";
  const navPoints: TimePoint[] = p.series.map((s) => ({
    id: s.date,
    label: fmtShortDate(s.date, lastDate),
    value: s.nav.toNumber(),
    display: `${fmtDate(s.date)}: ${fmtMoney(s.nav, ccy)}`,
    note: s.flow.isZero()
      ? undefined
      : `${s.flow.isNegative() ? "Abfluss" : "Zufluss"} ${fmtMoney(s.flow, ccy)}`,
  }));
  const barPoints: TimePoint[] = [...rows].reverse().map((r) => ({
    id: r.period,
    label: fmtPeriod(r.period),
    value: r.changeExFlows.toNumber(),
    display: `${fmtMoney(r.changeExFlows, ccy)} (TWR ${r.twr.times(100).toFixed(2).replace(".", ",")} %)`,
  }));
  const unit = ccy === "EUR" ? "€" : ccy === "USD" ? "$" : ccy;

  return (
    <>
      {tabs}
      <div className="mb-3 flex flex-wrap items-end gap-6">
        <nav aria-label="Gruppierung" className="flex gap-1 text-xs">
          {GROUPINGS.map((x) => (
            <Link
              key={x.key}
              href={`/rendite?gruppe=${x.key}`}
              aria-current={x.key === grouping ? "true" : undefined}
              className={`rounded border px-2 py-1 ${x.key === grouping ? "border-gold bg-raised text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {x.label}
            </Link>
          ))}
        </nav>
        <div className="hidden md:block">
          <KpiStrip portfolio={p} size="md" />
        </div>
      </div>
      <div className="mb-4 grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel
          title="Depotwert (NLV)"
          hint="Depotwert laut IBKR (Net Liquidation Value) am Ende jedes Tages bzw. Zeitraums."
        >
          <TimeChart
            points={navPoints}
            kind="line"
            unit={unit}
            label="Depotwert im Zeitverlauf, Punkte markieren Ein- und Auszahlungen"
          />
          <p className="mt-1 text-[11px] text-muted">
            <span className="mr-1 inline-block size-2 rounded-full bg-info" />
            Ein- und Auszahlungen
          </p>
        </Panel>
        <Panel
          title="Änderung ohne Ein- und Auszahlungen"
          hint="Ergebnis je Zeitraum: Änderung des Depotwerts abzüglich Ein- und Auszahlungen."
        >
          <TimeChart
            points={barPoints}
            kind="bar"
            unit={unit}
            label="Veränderung des Depotwerts je Zeitraum ohne Ein- und Auszahlungen"
          />
        </Panel>
      </div>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={`${tableClass} whitespace-nowrap`} data-testid="period-report">
          <thead>
            <tr>
              <th className={th}>Datum</th>
              <th className={thr}>Depotwert (NLV)</th>
              <HintTh
                align="right"
                label="Rendite (TWR)"
                hint="Zeitgewichtete Rendite: Tagesrenditen ohne Ein- und Auszahlungen, verkettet über den Zeitraum."
              />
              <th className={thr}>Trades</th>
              <HintTh
                align="right"
                label="Änderung Depotwert"
                hint="NLV am Ende minus NLV am Anfang des Zeitraums, einschließlich Ein- und Auszahlungen."
              />
              <HintTh
                align="right"
                label="Änderung ohne Ein-/Auszahlungen"
                hint="Änderung des Depotwerts abzüglich Ein- und Auszahlungen sowie Transfers, also das Ergebnis aus dem Handel."
              />
              <HintTh
                align="right"
                label="Cashflow Optionen / Rendite Depotwert"
                hint="Netto-Prämien aller Optionsgeschäfte nach Gebühren im Zeitraum, dazu ihr Anteil am Depotwert zu Beginn."
              />
              <th className={thr}>Cashflow PUTs</th>
              <th className={thr}>Cashflow CALLs</th>
              <th className={thr}>gekaufte Optionen</th>
              <th className={thr}>verkaufte Optionen</th>
              <th className={thr}>Cashflow Aktien</th>
              <HintTh
                align="right"
                label="Cashflow Andere"
                hint="Cashflow aus Geschäften, die weder Aktien noch Optionen sind (z. B. Futures)."
              />
              <th className={thr}>Cashflow Summe</th>
              <HintTh
                align="right"
                label={`Realisiert Summe (${lotMethodLabel(p)})`}
                hint="Realisierte Gewinne und Verluste aus allen Schließungen im Zeitraum, in Basiswährung, nach der Lot-Methode des Depots (FIFO oder LOFO, unter Verbindungen)."
              />
              <th className={thr}>Realisiert Optionen</th>
              <th className={thr}>Realisiert Aktien</th>
              <HintTh
                align="right"
                label="Implizite Währungsumwandlungen"
                hint="Bei Geschäften in Fremdwährung rechnet IBKR den Einstand zum Kurs der Eröffnung und den Erlös zum Kurs der Schließung in die Basiswährung um, auch wenn genug Bargeld in der Fremdwährung da ist. Die Differenz ist ein Währungsgewinn bzw. -verlust, der im Konto nicht sichtbar ist, aber im realisierten Ergebnis steckt. Realisiert Summe = Optionen + Aktien + Währung + Andere."
              />
              <th className={thr}>Realisiert Andere</th>
              <th className={thr}>Dividenden</th>
              <th className={thr}>Steuern</th>
              <HintTh
                align="right"
                label="Gebühren / pro Trade"
                hint="Summe der Gebühren und Durchschnitt je Trade (Order)."
              />
              <th className={thr}>Zinszahlungen</th>
              <th className={thr}>Zinsgutschriften</th>
              <th className={thr}>Einzahlungen</th>
              <th className={thr}>Auszahlungen</th>
              <th className={thr}>Transfers ein</th>
              <th className={thr}>Transfers aus</th>
              <th className={th}>Optionsstatistik</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const hasNav = navPeriods.has(r.period);
              const pctNav = hasNav && r.navStart.gt(0) ? r.change.div(r.navStart) : null;
              const a = (v: typeof r.change) => <Amount value={v} currency={ccy} digits={0} />;
              const dash = <span className="text-muted">-</span>;
              return (
                <tr key={r.period} className={rowClass}>
                  <td className={td}>{fmtPeriod(r.period)}</td>
                  <td className={tdr}>{hasNav ? a(r.navEnd) : dash}</td>
                  <td className={tdr}>{hasNav ? <Pct value={r.twr} /> : dash}</td>
                  <td className={tdr}>{r.trades}</td>
                  <td className={tdr}>
                    {hasNav ? (
                      <>
                        {a(r.change)} / <Pct value={pctNav} />
                      </>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={tdr}>
                    {hasNav ? (
                      <>
                        {a(r.changeExFlows)} / <Pct value={r.twr} />
                      </>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={tdr}>
                    {a(r.cashflow.options)} / <Pct value={r.optionYield} />
                  </td>
                  <td className={tdr}>{a(r.cashflow.puts)}</td>
                  <td className={tdr}>{a(r.cashflow.calls)}</td>
                  <td className={tdr}>{a(r.cashflow.optionsBought)}</td>
                  <td className={tdr}>{a(r.cashflow.optionsSold)}</td>
                  <td className={tdr}>{a(r.cashflow.stocks)}</td>
                  <td className={tdr}>{a(r.cashflow.other)}</td>
                  <td className={tdr}>{a(r.cashflow.total)}</td>
                  <td className={tdr}>{a(r.realized.total)}</td>
                  <td className={tdr}>{a(r.realized.options)}</td>
                  <td className={tdr}>{a(r.realized.stocks)}</td>
                  <td className={tdr}>{a(r.realized.currency)}</td>
                  <td className={tdr}>{a(r.realized.other)}</td>
                  <td className={tdr}>{a(r.dividends)}</td>
                  <td className={tdr}>{a(r.taxes)}</td>
                  <td className={tdr}>
                    {a(r.fees)} / <Amount value={r.feesPerTrade} currency={ccy} />
                  </td>
                  <td className={tdr}>{a(r.interestPaid)}</td>
                  <td className={tdr}>{a(r.interestReceived)}</td>
                  <td className={tdr}>{a(r.deposits)}</td>
                  <td className={tdr}>{a(r.withdrawals)}</td>
                  <td className={tdr}>{a(r.transfersIn)}</td>
                  <td className={tdr}>{a(r.transfersOut)}</td>
                  <td className={td}>
                    <OptionStatsBadges stats={toOptionStats(r.optionStats)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
