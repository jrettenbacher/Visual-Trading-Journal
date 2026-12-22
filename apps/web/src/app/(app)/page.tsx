import {
  type AssetType,
  capitalOverview,
  cashBalances,
  type Decimal,
  holdingsFromLots,
  type Money,
  money,
} from "@vtj/core";
import Link from "next/link";
import { Donut, Gauge, IX, OTHER_COLOR, SERIES, type Slice } from "@/components/charts";
import { Amount, EmptyState, Panel, Tabs, td, th } from "@/components/ui";
import { fmtDate, fmtMoney, fmtNumber, fmtPercent } from "@/lib/format";
import { UNASSIGNED, UNASSIGNED_LABEL } from "@/lib/journal";
import { type Journal, loadJournal } from "@/lib/journal-db";
import { convertSafe, getPortfolio, type Portfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { ZERO } from "@/lib/view-helpers";
import { DEPOT_TABS } from "./depot-tabs";

export const dynamic = "force-dynamic";

const ASSET_LABEL: Record<AssetType, string> = {
  "asset-long": "Asset-Long",
  "asset-short": "Asset-Short",
  "+C": "+C (Long-Call)",
  "-C": "-C (Short-Call)",
  "+P": "+P (Long-Put)",
  "-P": "-P (Short-Put)",
};

/** Farben wie die Typ-Badges: Aktien Silber, Calls Info-Blau, Puts Gold; Short kräftiger. */
const ASSET_COLOR: Record<AssetType, string> = {
  "asset-long": SERIES[2] ?? OTHER_COLOR,
  "asset-short": SERIES[6] ?? OTHER_COLOR,
  "+C": SERIES[4] ?? OTHER_COLOR,
  "-C": SERIES[1] ?? OTHER_COLOR,
  "+P": SERIES[5] ?? OTHER_COLOR,
  "-P": SERIES[0] ?? OTHER_COLOR,
};

/** Hebel: bis 1 grün, bis 2 gelb, darüber rot (Annahme, bis Jörg eigene Schwellen festlegt). */
const LEVERAGE_ZONES = [
  { to: 1, color: IX.positive },
  { to: 2, color: IX.warning },
  { to: 4, color: IX.negative },
];
/** Einordnung des Hebels als Text unter dem Tacho, Schwellen wie die Farben. */
function leverageAdvice(leverage: number | null): { cls: string; text: string } | null {
  if (leverage == null) return null;
  if (leverage > 2)
    return {
      cls: "text-loss",
      text: "Alarmstufe rot: Es ist mehr Kapital gebunden bzw. investiert, als Cash und Investments hergeben. Hebel reduzieren.",
    };
  if (leverage > 1)
    return {
      cls: "text-warning",
      text: "Achtung: Gebundenes und investiertes Kapital übersteigen das eigene Kapital. Weitere Positionen erhöhen den Hebel.",
    };
  return {
    cls: "text-gain",
    text: "Im grünen Bereich: Gebundenes und investiertes Kapital sind durch eigenes Kapital gedeckt.",
  };
}

const HINTS = {
  capital:
    "Aufteilung des eingesetzten Kapitals: investiert (Kaufwert der Long-Positionen), gebunden (Strike × Multiplikator × Kontrakte ungedeckter Short-Optionen) und frei bzw. gehebelt (fehlender Betrag, wenn mehr gebunden und investiert ist, als Cash da ist).",
  leverage:
    "Hebel = (investiertes + gebundenes Kapital) / (Cash + investiertes Kapital zum Kaufwert). Bis 1 grün, bis 2 gelb, darüber rot.",
  cashRatio:
    "Cashquote = freies Kapital (Cash − gebundenes Kapital) / (Cash + investiertes Kapital zum Kaufwert). Negativ, wenn mehr Kapital gebunden ist, als Cash da ist.",
  risk: "Investiertes und gebundenes Kapital der offenen Positionen je Risikoklasse. Die Risikoklasse vergibst du je Basiswert unter Positionen.",
  sector:
    "Investiertes und gebundenes Kapital der offenen Positionen je Branche. Die Branche vergibst du je Basiswert unter Positionen.",
  positions:
    "Investiertes und gebundenes Kapital je Basiswert; die größten Positionen einzeln, der Rest als Sonstige.",
  assetTypes:
    "Kapital je Art: Aktien long/short sowie gekaufte (+) und verkaufte (−) Calls (C) und Puts (P).",
  overview:
    "Kennzahlen der Kapitalübersicht in Anzeigewährung. ⚡ markiert Beträge, die mit dem Kurs des letzten Imports umgerechnet sind.",
  cash: "Barguthaben je Währung aus allen importierten Buchungen, umgerechnet mit dem Kurs des letzten Imports, und zum Vergleich das Cash laut IBKR.",
};

const CASH_ZONES = [
  { to: 0, color: IX.negative },
  { to: 20, color: IX.warning },
  { to: 100, color: IX.positive },
];

function latestNavCash(p: Portfolio): Money[] {
  const latest = new Map<string, { date: string; cash: Decimal | null }>();
  for (const n of p.input.navs) {
    if (!p.ibkrIds.has(n.accountId)) continue;
    const cur = latest.get(n.accountId);
    if (!cur || n.date > cur.date) latest.set(n.accountId, { date: n.date, cash: n.cash });
  }
  const out: Money[] = [];
  for (const [id, v] of latest) {
    const base = p.ctx.baseCurrency.get(id);
    if (v.cash && base) out.push(money(v.cash, base));
  }
  return out;
}

/**
 * Kapitalbindung (investiert + gebunden) je Risikoklasse bzw. Branche. Basiswerte
 * ohne Eintrag erscheinen als eigenes Stück "nicht zugeordnet" (grau).
 */
function journalSlices(
  byUnderlying: { underlyingKey: string; amount: Money }[],
  journal: Journal,
  field: "riskClass" | "sector",
  fmt0: (d: Decimal) => string,
): { slices: Slice[]; unassigned: number } {
  const sums = new Map<string, Decimal>();
  let unassigned = 0;
  for (const u of byUnderlying) {
    const v = journal.positions.get(u.underlyingKey)?.[field] ?? null;
    if (!v) unassigned++;
    const k = v ?? UNASSIGNED;
    sums.set(k, (sums.get(k) ?? ZERO).plus(u.amount.amount));
  }
  const named = [...sums.entries()]
    .filter(([k]) => k !== UNASSIGNED)
    .sort((a, b) => b[1].cmp(a[1]));
  const slices: Slice[] = named.slice(0, 7).map(([k, v], i) => ({
    label: k,
    value: v.toNumber(),
    display: fmt0(v),
    color: SERIES[i] ?? OTHER_COLOR,
  }));
  const rest = named.slice(7).reduce((a, [, v]) => a.plus(v), ZERO);
  if (rest.gt(0))
    slices.push({
      label: "Andere",
      value: rest.toNumber(),
      display: fmt0(rest),
      color: IX.lineStrong,
    });
  const none = sums.get(UNASSIGNED);
  if (none?.gt(0))
    slices.push({
      label: UNASSIGNED_LABEL,
      value: none.toNumber(),
      display: fmt0(none),
      color: OTHER_COLOR,
    });
  return { slices, unassigned };
}

export default async function DepotPage() {
  const session = await requireUser();
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
  ]);
  const tabs = <Tabs items={DEPOT_TABS} active="/" />;
  if (!p) {
    return (
      <>
        {tabs}
        <EmptyState>
          Depots verbindest du unter{" "}
          <Link className="text-gold-text hover:text-gold" href="/verbindungen">
            Verbindungen
          </Link>
          . Die Historie wird im Hintergrund geladen.
        </EmptyState>
      </>
    );
  }
  const ccy = p.currency;
  const asOf = p.asOf ?? new Date().toISOString().slice(0, 10);

  // Barguthaben je Währung aus allen Geldbewegungen, Abgleich mit dem NAV-Cash von IBKR.
  const balances = new Map<string, Decimal>();
  for (const id of p.ibkrIds) {
    for (const [c, v] of cashBalances(p.input, id, asOf)) {
      balances.set(c, (balances.get(c) ?? ZERO).plus(v));
    }
  }
  const navCash = latestNavCash(p);
  const cashMoney: Money[] =
    navCash.length === p.ibkrIds.size
      ? navCash
      : [...balances.entries()].map(([c, v]) => money(v, c));

  let overview: ReturnType<typeof capitalOverview> | null = null;
  try {
    overview = capitalOverview({
      holdings: holdingsFromLots(
        p.analysis.fifo.openLots.filter((l) => p.ibkrIds.has(l.accountId)),
      ),
      cash: cashMoney,
      currency: ccy,
      fx: p.fx,
      date: asOf,
    });
  } catch {
    overview = null;
  }
  if (!overview) {
    return (
      <>
        {tabs}
        <EmptyState>
          Für die Umrechnung nach {ccy} fehlen Wechselkurse. Nach dem nächsten Import sind sie da.
        </EmptyState>
      </>
    );
  }
  const o = overview;
  const num = (d: Decimal) => d.toNumber();
  const fmt0 = (d: Decimal) => fmtMoney(d, ccy, 0);
  const coveredBound = o.bound.amount.minus(o.leveraged.amount);
  const capitalSlices: Slice[] = [
    {
      label: "Investiert",
      value: num(o.invested.amount),
      display: fmt0(o.invested.amount),
      color: SERIES[0] ?? "",
    },
    {
      label: "Gebunden (gedeckt)",
      value: num(coveredBound),
      display: fmt0(coveredBound),
      color: SERIES[3] ?? "",
    },
    {
      label: "Gehebelt",
      value: num(o.leveraged.amount),
      display: fmt0(o.leveraged.amount),
      color: IX.negative,
    },
    {
      label: "Frei",
      value: num(o.free.amount.isNegative() ? ZERO : o.free.amount),
      display: fmt0(o.free.amount),
      color: SERIES[2] ?? "",
    },
  ];
  const top = o.byUnderlying.filter((u) => u.amount.amount.gt(0));
  const positionSlices: Slice[] = top.slice(0, 6).map((u, i) => ({
    label: u.symbol,
    value: num(u.amount.amount),
    display: fmt0(u.amount.amount),
    color: SERIES[i] ?? OTHER_COLOR,
  }));
  const rest = top.slice(6).reduce((a, u) => a.plus(u.amount.amount), ZERO);
  if (rest.gt(0))
    positionSlices.push({
      label: "Andere",
      value: num(rest),
      display: fmt0(rest),
      color: OTHER_COLOR,
    });
  const typeSlices: Slice[] = (Object.keys(ASSET_LABEL) as AssetType[]).map((t) => ({
    label: ASSET_LABEL[t],
    value: num(o.byType[t].amount),
    display: fmt0(o.byType[t].amount),
    color: ASSET_COLOR[t],
  }));
  const risk = journalSlices(top, journal, "riskClass", fmt0);
  const sector = journalSlices(top, journal, "sector", fmt0);
  const leverage = o.leverage ? num(o.leverage) : null;
  const advice = leverageAdvice(leverage);
  const cashRatio = o.cashRatio ? num(o.cashRatio) * 100 : null;
  const sortedBalances = [...balances.entries()]
    .filter(([, v]) => !v.isZero())
    .sort(([a], [b]) => (a === ccy ? -1 : b === ccy ? 1 : a.localeCompare(b)));
  const navCashSum =
    navCash.length > 0
      ? navCash.reduce((a, m) => a.plus(convertSafe(p, m.amount, m.currency, asOf) ?? ZERO), ZERO)
      : null;
  let balanceSum = ZERO;
  for (const [c, v] of sortedBalances)
    balanceSum = balanceSum.plus(convertSafe(p, v, c, asOf) ?? ZERO);

  return (
    <>
      {tabs}
      {/* Spiegelsymmetrisch: Tacho | Kapital | Tacho, darunter immer zwei gleich breite Kacheln. */}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
        <Panel title="Kapitalübersicht" hint={HINTS.capital} className="lg:col-span-2 xl:order-2">
          <Donut slices={capitalSlices} empty="Keine offenen Positionen" />
        </Panel>
        <Panel hint={HINTS.leverage} className="xl:order-1">
          <Gauge
            label="Hebel"
            value={leverage}
            display={o.leverage ? fmtNumber(o.leverage, 1) : "-"}
            min={0}
            max={4}
            zones={LEVERAGE_ZONES}
            ticks={[0, 1, 2, 3, 4]}
          />
          {advice ? (
            <p className={`mt-1 text-xs ${advice.cls}`} data-testid="leverage-advice">
              ● {advice.text}
            </p>
          ) : null}
        </Panel>
        <Panel hint={HINTS.cashRatio} className="xl:order-3">
          <Gauge
            label="Cashquote"
            value={cashRatio}
            display={o.cashRatio ? fmtPercent(o.cashRatio, 1) : "-"}
            min={0}
            max={100}
            zones={CASH_ZONES}
            ticks={[0, 100]}
          />
        </Panel>
        <Panel
          title="Risikoverteilung"
          hint={HINTS.risk}
          className="xl:order-4 xl:col-span-2"
          footer={
            risk.unassigned > 0 ? (
              <Link href="/positionen?risiko=-">» Zuordnung vervollständigen</Link>
            ) : (
              <Link href="/positionen">» Offene Positionen</Link>
            )
          }
        >
          <div data-testid="risk-distribution">
            <Donut slices={risk.slices} empty="Keine offenen Positionen" />
          </div>
        </Panel>
        <Panel
          title="Branchenverteilung"
          hint={HINTS.sector}
          className="xl:order-4 xl:col-span-2"
          footer={
            sector.unassigned > 0 ? (
              <Link href="/positionen?branche=-">» Zuordnung vervollständigen</Link>
            ) : (
              <Link href="/positionen">» Offene Positionen</Link>
            )
          }
        >
          <div data-testid="sector-distribution">
            <Donut slices={sector.slices} empty="Keine offenen Positionen" />
          </div>
        </Panel>
        <Panel
          title={`Positionsverteilung (${top.length} Positionen)`}
          hint={HINTS.positions}
          className="xl:order-4 xl:col-span-2"
          footer={<Link href="/positionen">» Offene Positionen</Link>}
        >
          <Donut slices={positionSlices} empty="Keine offenen Positionen" />
        </Panel>
        <Panel
          title="Asset-Typen"
          hint={HINTS.assetTypes}
          className="xl:order-4 xl:col-span-2"
          footer={<Link href="/positionen">» Offene Positionen</Link>}
        >
          <Donut slices={typeSlices} empty="Keine offenen Positionen" />
        </Panel>
        <Panel title="Kapitalübersicht" hint={HINTS.overview} className="xl:order-4 xl:col-span-2">
          <dl className="space-y-3 text-sm" data-testid="capital-overview">
            <div>
              <dt className="inline">Freies Kapital: </dt>
              <dd className="inline font-semibold">
                <Amount value={o.free.amount} currency={ccy} converted />
              </dd>{" "}
              <span className="text-muted">
                (von <span className="amount">{fmtMoney(o.cash.amount, ccy)}</span>)
              </span>
            </div>
            <div>
              <dt className="inline">Gebundenes Kapital: </dt>
              <dd className="inline">
                <Amount value={o.bound.amount} currency={ccy} converted />
              </dd>
            </div>
            <div>
              <dt className="inline">Investiertes Kapital zum Kaufwert: </dt>
              <dd className="inline">
                <Amount value={o.invested.amount} currency={ccy} converted />
              </dd>
            </div>
            <div>
              <dt className="inline">Cash und Investments zum Kaufwert (Σ): </dt>
              <dd className="inline">
                <Amount value={o.cashAndInvestments.amount} currency={ccy} converted />
              </dd>
            </div>
            <div>
              <dt className="inline">Cashquote: </dt>
              <dd className="inline">{o.cashRatio ? fmtPercent(o.cashRatio, 1) : "-"}</dd>
            </div>
            <div>
              <dt className="inline">Hebel: </dt>
              <dd className="inline">{o.leverage ? fmtNumber(o.leverage, 2) : "-"}</dd>
            </div>
          </dl>
        </Panel>
        <Panel
          title="Barguthaben"
          hint={HINTS.cash}
          className="xl:order-4 xl:col-span-2"
          footer={<Link href="/bar">» Bar-Transaktionen</Link>}
        >
          <p className="mb-2 text-[11px] text-muted">
            Je Währung aus allen importierten Buchungen.
          </p>
          <table className="w-full text-xs" data-testid="cash-balances">
            <thead>
              <tr>
                <th className={th}>Währung</th>
                <th className={th}>Wechselkurs zu {ccy}</th>
                <th className={`${th} text-right`}>Wert</th>
              </tr>
            </thead>
            <tbody>
              {sortedBalances.map(([c, v]) => {
                const rate = c === ccy ? null : convertSafe(p, ZERO.plus(1), c, asOf);
                return (
                  <tr key={c} className="border-t border-border">
                    <td className={td}>{c}</td>
                    <td className={td}>{rate ? fmtMoney(rate, ccy, 5) : "-"}</td>
                    <td className={`${td} text-right`}>
                      <Amount value={v} currency={c} />
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-border font-semibold">
                <td className={td} colSpan={2}>
                  Summe in {ccy} (Anzeigewährung)
                </td>
                <td className={`${td} text-right`}>
                  <Amount value={balanceSum} currency={ccy} converted />
                </td>
              </tr>
              <tr className="border-t border-border text-muted">
                <td className={td} colSpan={2}>
                  Cash laut IBKR (NAV vom {fmtDate(asOf)})
                </td>
                <td className={`${td} text-right`}>
                  {navCashSum ? <Amount value={navCashSum} currency={ccy} converted /> : "-"}
                </td>
              </tr>
            </tbody>
          </table>
          {navCashSum?.minus(balanceSum).abs().gt(1) ? (
            <p className="mt-2 text-[11px] text-warning">
              Die Summe aus den importierten Buchungen weicht vom Cash laut IBKR ab. Meist fehlt ein
              Teil der Historie (Einzahlungen vor dem ersten Import); Freies Kapital und Cashquote
              rechnen mit dem Wert von IBKR.
            </p>
          ) : null}
        </Panel>
      </div>
    </>
  );
}
