import { Decimal } from "decimal.js";
import type { Lot } from "./fifo.ts";
import {
  type Execution,
  type IsoDate,
  isOption,
  type NavInput,
  type OpenPositionInput,
} from "./model.ts";

/**
 * Optionen können nach ihrem Verfallstag nicht mehr offen sein: Sie sind
 * verfallen, zugeteilt oder ausgeübt. Fehlt die Buchung dazu in den
 * IBKR-Daten (Lücke in der Historie, Query ohne diese Zeilen), bleibt im
 * FIFO ein Lot übrig, das IBKR längst nicht mehr führt. Solche Lots werden
 * hier als zum Verfallstag verfallen geschlossen (Preis 0, keine Gebühr) und
 * als Warnung gemeldet.
 *
 * Bedingungen: der Verfallstag liegt vor dem Stichtag des Kontos (letzter
 * Positionsbericht bzw. letzter NAV-Tag), und der letzte Positionsbericht
 * von IBKR führt die Option nicht.
 *
 * Wirtschaftlich gleicht das einer Zuteilung, denn auch dort realisiert der
 * Rechenkern die Prämie auf der Option. Fehlt dagegen die Aktienseite einer
 * Zuteilung, zeigt das der Abgleich mit IBKR als Abweichung.
 */

export const SYNTHETIC_EXPIRY = "VTJ-SyntheticExpiry";

export function isSyntheticExpiry(e: Pick<Execution, "transactionType">): boolean {
  return e.transactionType === SYNTHETIC_EXPIRY;
}

/** Stichtag je Konto: letzter Positionsbericht, sonst letzter NAV-Tag. */
export function referenceDates(
  openPositions: readonly OpenPositionInput[],
  navs: readonly NavInput[] = [],
): Map<string, IsoDate> {
  const out = new Map<string, IsoDate>();
  const bump = (account: string, date: IsoDate) => {
    const cur = out.get(account);
    if (!cur || date > cur) out.set(account, date);
  };
  for (const p of openPositions) bump(p.accountId, p.reportDate);
  for (const n of navs) bump(n.accountId, n.date);
  return out;
}

export function missingExpirations(params: {
  openLots: readonly Lot[];
  openPositions: readonly OpenPositionInput[];
  navs?: readonly NavInput[];
}): { executions: Execution[]; warnings: string[] } {
  const refDates = referenceDates(params.openPositions, params.navs);

  // Was IBKR im jeweils letzten Positionsbericht führt.
  const lastReport = new Map<string, IsoDate>();
  for (const p of params.openPositions) {
    const cur = lastReport.get(p.accountId);
    if (!cur || p.reportDate > cur) lastReport.set(p.accountId, p.reportDate);
  }
  const held = new Set<string>();
  for (const p of params.openPositions) {
    if (p.reportDate === lastReport.get(p.accountId) && !p.quantity.isZero()) {
      held.add(`${p.accountId}|${p.instrument.conid}`);
    }
  }

  const byConid = new Map<string, { lot: Lot; quantity: Decimal }>();
  for (const lot of params.openLots) {
    const expiry = lot.instrument.expiry;
    if (!isOption(lot.instrument) || !expiry) continue;
    const ref = refDates.get(lot.accountId);
    if (!ref || expiry >= ref) continue;
    const k = `${lot.accountId}|${lot.instrument.conid}`;
    if (held.has(k)) continue;
    const cur = byConid.get(k);
    byConid.set(k, { lot, quantity: (cur?.quantity ?? new Decimal(0)).plus(lot.quantity) });
  }

  const executions: Execution[] = [];
  const warnings: string[] = [];
  const zero = new Decimal(0);
  for (const { lot, quantity } of byConid.values()) {
    if (quantity.isZero()) continue;
    const expiry = lot.instrument.expiry as IsoDate;
    executions.push({
      key: `vtj-ep:${lot.accountId}:${lot.instrument.conid}`,
      accountId: lot.accountId,
      orderId: null,
      instrument: lot.instrument,
      dateTime: `${expiry}T16:20:00`,
      tradeDate: expiry,
      quantity: quantity.neg(),
      price: zero,
      proceeds: zero,
      commission: zero,
      taxes: zero,
      netCash: zero,
      fxRateToBase: new Decimal(1),
      openClose: "C",
      notes: ["Ep"],
      transactionType: SYNTHETIC_EXPIRY,
      ibkrRealized: null,
    });
    warnings.push(
      `${lot.accountId} ${lot.instrument.symbol}: Verfall/Zuteilung am ${expiry} fehlt in den IBKR-Daten, ${quantity.toString()} Kontrakte als verfallen angenommen`,
    );
  }
  return { executions, warnings };
}
