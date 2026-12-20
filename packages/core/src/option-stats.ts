import { Decimal } from "decimal.js";
import type { Closing } from "./fifo.ts";
import { type IsoDate, isOption } from "./model.ts";

/**
 * Optionsstatistik: je Optionsart (−P, −C, +P, +C) die Anteile der beendeten
 * Optionen nach Ausgang, immer in der Reihenfolge verfallen (grün),
 * zugeteilt bzw. ausgeübt (rot), vorzeitig geschlossen (grau).
 * Gezählt werden geschlossene Kontrakte, damit eine Order über 10 Kontrakte
 * mehr wiegt als eine über einen.
 */

export type OptionKind = "-P" | "-C" | "+P" | "+C";
export const OPTION_KINDS: readonly OptionKind[] = ["-P", "-C", "+P", "+C"];

export interface OutcomeShare {
  contracts: Decimal;
  /** Anteil 0…1. */
  share: Decimal;
}

export interface OptionKindStats {
  kind: OptionKind;
  total: Decimal;
  expired: OutcomeShare;
  assigned: OutcomeShare;
  closed: OutcomeShare;
}

export function optionKindOf(c: Pick<Closing, "side" | "instrument">): OptionKind | null {
  if (!isOption(c.instrument) || !c.instrument.putCall) return null;
  return `${c.side === "short" ? "-" : "+"}${c.instrument.putCall}` as OptionKind;
}

const ZERO = new Decimal(0);

export function optionStats(
  closings: readonly Closing[],
  range?: { from?: IsoDate; to?: IsoDate },
): OptionKindStats[] {
  const acc = new Map<OptionKind, { expired: Decimal; assigned: Decimal; closed: Decimal }>();
  for (const c of closings) {
    const kind = optionKindOf(c);
    if (!kind) continue;
    if (range?.from && c.closeDate < range.from) continue;
    if (range?.to && c.closeDate > range.to) continue;
    const a = acc.get(kind) ?? { expired: ZERO, assigned: ZERO, closed: ZERO };
    if (c.outcome === "expired") a.expired = a.expired.plus(c.quantity);
    else if (c.outcome === "assigned" || c.outcome === "exercised")
      a.assigned = a.assigned.plus(c.quantity);
    else a.closed = a.closed.plus(c.quantity);
    acc.set(kind, a);
  }
  const out: OptionKindStats[] = [];
  for (const kind of OPTION_KINDS) {
    const a = acc.get(kind);
    if (!a) continue;
    const total = a.expired.plus(a.assigned).plus(a.closed);
    if (total.isZero()) continue;
    const part = (n: Decimal): OutcomeShare => ({ contracts: n, share: n.div(total) });
    out.push({
      kind,
      total,
      expired: part(a.expired),
      assigned: part(a.assigned),
      closed: part(a.closed),
    });
  }
  return out;
}
