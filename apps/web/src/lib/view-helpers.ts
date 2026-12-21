import { type Campaign, Decimal, isOption, type OptionKindStats, type OrderRow } from "@vtj/core";
import { todayInBerlin } from "@vtj/flex";
import type { OptionStat } from "@/components/ui";
import { fmtNumber } from "./format";
import type { Portfolio } from "./portfolio";

export const ZERO = new Decimal(0);

export function toOptionStats(stats: OptionKindStats[]): OptionStat[] {
  return stats.map((s) => ({
    kind: s.kind,
    total: s.total,
    expired: s.expired.contracts,
    assigned: s.assigned.contracts,
    closed: s.closed.contracts,
  }));
}

/** Optionsstatistik mehrerer Kampagnen zusammengefasst (Kontrakte addiert). */
export function mergeOptionStats(list: OptionKindStats[][]): OptionStat[] {
  const order = ["-P", "-C", "+P", "+C"] as const;
  const acc = new Map<string, OptionStat>();
  for (const stats of list) {
    for (const s of toOptionStats(stats)) {
      const a = acc.get(s.kind);
      if (!a) acc.set(s.kind, { ...s });
      else {
        a.total = a.total.plus(s.total);
        a.expired = a.expired.plus(s.expired);
        a.assigned = a.assigned.plus(s.assigned);
        a.closed = a.closed.plus(s.closed);
      }
    }
  }
  return order.map((k) => acc.get(k)).filter((s): s is OptionStat => s != null);
}

/** Bestände einer Kampagne: Aktien, Calls und Puts summiert. */
export function legTotals(
  c: Pick<Campaign, "legs">,
): { putCall: "P" | "C" | null; qty: Decimal }[] {
  let stock = ZERO;
  let calls = ZERO;
  let puts = ZERO;
  for (const l of c.legs) {
    if (l.instrument.putCall === "C") calls = calls.plus(l.quantity);
    else if (l.instrument.putCall === "P") puts = puts.plus(l.quantity);
    else stock = stock.plus(l.quantity);
  }
  return [
    { putCall: null, qty: stock },
    { putCall: "C" as const, qty: calls },
    { putCall: "P" as const, qty: puts },
  ].filter((x) => !x.qty.isZero());
}

export function matches(q: string, ...values: (string | null | undefined)[]): boolean {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  return values.some((v) => v?.toLowerCase().includes(needle));
}

export function today(): string {
  return todayInBerlin();
}

/** Bezeichnung eines Instruments in der Trade-Liste, z. B. "NVDA: 135 C". */
export function instrumentLabel(o: Pick<OrderRow, "instrument">): string {
  const i = o.instrument;
  if (!isOption(i)) return i.symbol;
  const under = i.underlyingSymbol ?? i.symbol.split(/\s+/)[0] ?? i.symbol;
  return `${under}: ${i.strike ? fmtNumber(i.strike, i.strike.isInteger() ? 0 : 2) : "?"} ${i.putCall ?? ""}`;
}

export interface Mark {
  /** Kurs je Stück der Aktie. */
  price: Decimal;
  /** Marktwert der Aktienposition. */
  value: Decimal;
}

const marksCache = new WeakMap<Portfolio["input"], Map<string, Mark>>();

/** Kurse aus dem jeweils letzten Positionsbericht je Depot, Schlüssel `Konto|conid`. */
export function marks(p: Pick<Portfolio, "input">): Map<string, Mark> {
  const cached = marksCache.get(p.input);
  if (cached) return cached;
  const latest = new Map<string, string>();
  for (const op of p.input.openPositions) {
    const cur = latest.get(op.accountId);
    if (!cur || op.reportDate > cur) latest.set(op.accountId, op.reportDate);
  }
  const out = new Map<string, Mark>();
  for (const op of p.input.openPositions) {
    if (latest.get(op.accountId) !== op.reportDate || !op.markPrice) continue;
    out.set(`${op.accountId}|${op.instrument.conid}`, {
      price: op.markPrice,
      value: op.positionValue ?? op.markPrice.times(op.quantity),
    });
  }
  marksCache.set(p.input, out);
  return out;
}

/** Kurs der Aktie einer offenen Kampagne, falls berichtet. */
export function markOf(p: Pick<Portfolio, "input">, c: Pick<Campaign, "accountId" | "legs">) {
  const stockLeg = c.legs.find((l) => l.instrument.putCall == null);
  return stockLeg ? marks(p).get(`${c.accountId}|${stockLeg.instrument.conid}`) : undefined;
}

/** Detailseite einer Position (alle Kampagnen eines Basiswerts). */
export function positionHref(underlyingKey: string): string {
  return `/positionen/${encodeURIComponent(underlyingKey)}`;
}

/** Lot-Methode der Ansicht für Spaltenköpfe: "FIFO", "LOFO" oder gemischt "FIFO/LOFO". */
export function lotMethodLabel(p: { selection: { accounts: { lotMethod: string }[] } }): string {
  const methods = new Set(p.selection.accounts.map((a) => a.lotMethod.toUpperCase()));
  return methods.size === 1 ? ([...methods][0] ?? "FIFO") : "FIFO/LOFO";
}
