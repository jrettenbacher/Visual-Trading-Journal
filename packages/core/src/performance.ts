import { Decimal } from "decimal.js";
import { classifyCashTransaction, isExternalFlow } from "./cash-types.ts";
import { type Grouping, periodKey } from "./dates.ts";
import type { FxTable } from "./fx.ts";
import type { CoreInput, IsoDate, NavInput } from "./model.ts";
import { type CurrencyCode, type Money, money } from "./money.ts";

/**
 * Depotentwicklung und Rendite (TWR).
 *
 * Tagesrendite = (NLV heute − Ein- und Auszahlungen heute) / NLV gestern − 1,
 * für einen Zeitraum verkettet. Ein- und Auszahlungen verzerren die Rendite
 * so nicht. In Gruppenansichten werden interne Überträge zwischen Konten der
 * Gruppe herausgerechnet: Sie heben sich im Gruppen-NLV auf und zählen nicht
 * als Zu- oder Abfluss.
 */

export type FlowKind = "deposit" | "withdrawal" | "transfer-in" | "transfer-out";

export interface ExternalFlow {
  key: string;
  accountId: string;
  date: IsoDate;
  /** Vorzeichenbehaftet, Zufluss positiv. */
  amount: Money;
  /** Kurs Buchungswährung → Basiswährung, falls bekannt. */
  fxRateToBase: Decimal | null;
  kind: FlowKind;
  counterpartyAccountId: string | null;
  internal: boolean;
}

/**
 * Externe Geldflüsse eines oder mehrerer Konten: Ein- und Auszahlungen aus
 * Cash Transactions sowie Bar- und Wertpapierüberträge. Eine Ein- oder
 * Auszahlung, die als Übertrag mit gleichem Konto, Tag, Währung und Betrag
 * schon vorliegt, zählt nur einmal (der Übertrag kennt das Gegenkonto).
 */
export function externalFlows(
  input: Pick<CoreInput, "cashTransactions" | "cashTransfers" | "positionTransfers">,
): ExternalFlow[] {
  const flows: ExternalFlow[] = [];
  const transferIds = new Set<string>();
  for (const t of input.cashTransfers) {
    if (t.amount.isZero()) continue;
    transferIds.add(`${t.accountId}|${t.date}|${t.currency}|${t.amount.toString()}`);
    flows.push({
      key: t.key,
      accountId: t.accountId,
      date: t.date,
      amount: money(t.amount, t.currency),
      fxRateToBase: t.fxRateToBase,
      kind: t.amount.isNegative() ? "transfer-out" : "transfer-in",
      counterpartyAccountId: t.counterpartyAccountId,
      internal: t.internal,
    });
  }
  for (const t of input.positionTransfers) {
    const value = t.direction === "OUT" ? t.cost.abs().neg() : t.cost.abs();
    if (value.isZero()) continue;
    flows.push({
      key: t.key,
      accountId: t.accountId,
      date: t.date,
      amount: money(value, t.instrument.currency),
      fxRateToBase: t.fxRateToBase,
      kind: t.direction === "OUT" ? "transfer-out" : "transfer-in",
      counterpartyAccountId: t.counterpartyAccountId,
      internal: t.counterpartyAccountId != null,
    });
  }
  for (const c of input.cashTransactions) {
    const { category } = classifyCashTransaction(c.type, c.amount);
    if (!isExternalFlow(category)) continue;
    if (transferIds.has(`${c.accountId}|${c.date}|${c.currency}|${c.amount.toString()}`)) continue;
    flows.push({
      key: c.key,
      accountId: c.accountId,
      date: c.date,
      amount: money(c.amount, c.currency),
      fxRateToBase: c.fxRateToBase,
      kind: category === "withdrawal" ? "withdrawal" : "deposit",
      counterpartyAccountId: null,
      internal: false,
    });
  }
  return flows;
}

/** Ein Fluss ist intern, wenn sein Gegenkonto ebenfalls in der Ansicht liegt. */
export function isInternalTo(flow: ExternalFlow, accountIds: ReadonlySet<string>): boolean {
  return flow.counterpartyAccountId != null && accountIds.has(flow.counterpartyAccountId);
}

export interface SeriesContext {
  /** Konten der Ansicht (Einzeldepot oder Gruppe). */
  accountIds: readonly string[];
  /** Basiswährung je Konto. */
  baseCurrency: ReadonlyMap<string, CurrencyCode>;
  /** Anzeigewährung (EUR oder USD). */
  currency: CurrencyCode;
  fx: FxTable;
}

/** Rechnet einen Betrag mit dem Kurs seines Tages in die Anzeigewährung um. */
export function toDisplay(
  ctx: Pick<SeriesContext, "currency" | "fx">,
  amount: Decimal,
  currency: CurrencyCode,
  date: IsoDate,
  base?: { currency: CurrencyCode; fxRateToBase: Decimal | null },
): Decimal {
  if (currency === ctx.currency) return amount;
  if (base?.fxRateToBase?.gt(0) && currency !== base.currency) {
    const inBase = amount.times(base.fxRateToBase);
    if (base.currency === ctx.currency) return inBase;
    return ctx.fx.apply(inBase, base.currency, ctx.currency, date);
  }
  return ctx.fx.apply(amount, currency, ctx.currency, date);
}

export interface DailyValue {
  date: IsoDate;
  /** NLV in Anzeigewährung. */
  nav: Decimal;
  /** Externe Zu- und Abflüsse seit dem vorigen Punkt (Anzeigewährung). */
  flow: Decimal;
  /** Rendite seit dem vorigen Punkt; null ohne Vorwert. */
  return: Decimal | null;
}

const ZERO = new Decimal(0);
const ONE = new Decimal(1);

/**
 * NLV-Reihe einer Ansicht in Anzeigewährung. Fehlt für ein Konto an einem
 * Tag der Wert, gilt der letzte bekannte (vor dem ersten Wert: 0). Flüsse
 * zwischen zwei Stichtagen werden dem folgenden Stichtag zugeordnet.
 */
export function navSeries(
  navs: readonly NavInput[],
  flows: readonly ExternalFlow[],
  ctx: SeriesContext,
): DailyValue[] {
  const ids = new Set(ctx.accountIds);
  const rows = navs.filter((n) => ids.has(n.accountId));
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  if (dates.length === 0) return [];

  const byAccount = new Map<string, Map<IsoDate, Decimal>>();
  for (const r of rows) {
    const m = byAccount.get(r.accountId) ?? new Map<IsoDate, Decimal>();
    m.set(r.date, r.total);
    byAccount.set(r.accountId, m);
  }

  const flowByDate = new Map<IsoDate, Decimal>();
  for (const f of flows) {
    if (!ids.has(f.accountId) || isInternalTo(f, ids)) continue;
    const target = dates.find((d) => d >= f.date);
    if (!target) continue;
    const base = ctx.baseCurrency.get(f.accountId);
    const v = toDisplay(
      ctx,
      f.amount.amount,
      f.amount.currency,
      f.date,
      base ? { currency: base, fxRateToBase: f.fxRateToBase } : undefined,
    );
    flowByDate.set(target, (flowByDate.get(target) ?? ZERO).plus(v));
  }

  const last = new Map<string, Decimal>();
  const out: DailyValue[] = [];
  let prev: Decimal | null = null;
  for (const date of dates) {
    let nav = ZERO;
    // Ein Konto, das erst später Werte liefert (z. B. neues Depot in einer
    // Gruppe), zählt am ersten Tag als Zufluss, nicht als Gewinn.
    let joined = ZERO;
    for (const id of ids) {
      const v = byAccount.get(id)?.get(date);
      const base = ctx.baseCurrency.get(id) ?? ctx.currency;
      if (v) {
        if (!last.has(id) && prev != null) joined = joined.plus(toDisplay(ctx, v, base, date));
        last.set(id, v);
      }
      const cur = last.get(id);
      if (!cur) continue;
      nav = nav.plus(toDisplay(ctx, cur, base, date));
    }
    const flow = (flowByDate.get(date) ?? ZERO).plus(joined);
    const ret = prev?.gt(0) ? nav.minus(flow).div(prev).minus(ONE) : null;
    out.push({ date, nav, flow, return: ret });
    prev = nav;
  }
  return out;
}

/** Zeitgewichtete Rendite über die Punkte mit from < Datum ≤ to. */
export function twr(series: readonly DailyValue[], from?: IsoDate, to?: IsoDate): Decimal {
  let acc = ONE;
  for (const p of series) {
    if (from && p.date <= from) continue;
    if (to && p.date > to) continue;
    if (p.return) acc = acc.times(ONE.plus(p.return));
  }
  return acc.minus(ONE);
}

export interface PerformanceRow {
  period: string;
  from: IsoDate;
  to: IsoDate;
  navStart: Decimal;
  navEnd: Decimal;
  /** NLV Ende − NLV Anfang. */
  change: Decimal;
  flows: Decimal;
  /** Änderung ohne Ein- und Auszahlungen. */
  changeExFlows: Decimal;
  twr: Decimal;
}

/** Depotentwicklung je Woche, Monat oder Jahr, neueste zuerst. */
export function performanceByPeriod(
  series: readonly DailyValue[],
  grouping: Grouping,
): PerformanceRow[] {
  const rows: PerformanceRow[] = [];
  let prevNav = ZERO;
  let cur: PerformanceRow | null = null;
  let growth = ONE;
  for (const p of series) {
    const key = periodKey(p.date, grouping);
    if (!cur || cur.period !== key) {
      if (cur) {
        cur.twr = growth.minus(ONE);
        rows.push(cur);
        prevNav = cur.navEnd;
      }
      cur = {
        period: key,
        from: p.date,
        to: p.date,
        navStart: prevNav,
        navEnd: p.nav,
        change: ZERO,
        flows: ZERO,
        changeExFlows: ZERO,
        twr: ZERO,
      };
      growth = ONE;
    }
    cur.to = p.date;
    cur.navEnd = p.nav;
    cur.flows = cur.flows.plus(p.flow);
    cur.change = cur.navEnd.minus(cur.navStart);
    cur.changeExFlows = cur.change.minus(cur.flows);
    if (p.return) growth = growth.times(ONE.plus(p.return));
  }
  if (cur) {
    cur.twr = growth.minus(ONE);
    rows.push(cur);
  }
  return rows.reverse();
}

export interface HeaderKpis {
  date: IsoDate;
  nav: Decimal;
  week: PerformanceRow | null;
  month: PerformanceRow | null;
  year: PerformanceRow | null;
}

/** KPI-Leiste der Kopfzeile: NLV und Veränderung in KW, Monat und Jahr des letzten Stichtags. */
export function headerKpis(series: readonly DailyValue[]): HeaderKpis | null {
  const last = series[series.length - 1];
  if (!last) return null;
  const pick = (g: Grouping) =>
    performanceByPeriod(series, g).find((r) => r.period === periodKey(last.date, g)) ?? null;
  return {
    date: last.date,
    nav: last.nav,
    week: pick("week"),
    month: pick("month"),
    year: pick("year"),
  };
}
