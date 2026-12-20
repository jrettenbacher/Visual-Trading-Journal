import { Decimal } from "decimal.js";
import {
  byDateTime,
  type Execution,
  type InstrumentRef,
  type IsoDate,
  type IsoDateTime,
  isOption,
  type PositionTransfer,
} from "./model.ts";

/**
 * FIFO je Konto und conid, gebührenbereinigt, in Handelswährung und in
 * Basiswährung (mit dem fxRateToBase des jeweiligen Geschäfts).
 *
 * Konvention wie bei IBKR: Einstand eines Lots = −netCash der Eröffnung
 * (Long positiv, Short negativ). Realisiert = netCash-Anteil der Schließung
 * − Einstand-Anteil des Lots.
 *
 * Zuteilung und Ausübung schließen die Option (Prämie realisiert) und
 * eröffnen ein Aktien-Lot zum Strike; Verfall schließt zu 0 und realisiert
 * die volle Prämie bzw. den vollen Verlust.
 */

export type LotSide = "long" | "short";
export type CloseOutcome = "closed" | "expired" | "assigned" | "exercised";

export interface Lot {
  accountId: string;
  instrument: InstrumentRef;
  /** ibkr_key der Ausführung bzw. des Übertrags, der das Lot eröffnet hat. */
  openKey: string;
  openDateTime: IsoDateTime;
  side: LotSide;
  originalQuantity: Decimal;
  /** Verbleibende Menge, vorzeichenbehaftet. */
  quantity: Decimal;
  /** Verbleibender Einstand in Handelswährung (Long positiv, Short negativ). */
  cost: Decimal;
  /** Verbleibender Einstand in Basiswährung (Kurs der Eröffnung). */
  costBase: Decimal;
  fromTransfer: boolean;
}

export interface Closing {
  accountId: string;
  instrument: InstrumentRef;
  closeKey: string;
  openKey: string;
  openDateTime: IsoDateTime;
  closeDateTime: IsoDateTime;
  closeDate: IsoDate;
  side: LotSide;
  /** Geschlossene Menge (positiv). */
  quantity: Decimal;
  cost: Decimal;
  proceeds: Decimal;
  realized: Decimal;
  realizedBase: Decimal;
  outcome: CloseOutcome;
}

export interface ExecutionEffect {
  /** Geschlossene Menge (positiv). */
  closed: Decimal;
  /** Neu eröffnete Menge (positiv). */
  opened: Decimal;
  realized: Decimal;
  realizedBase: Decimal;
}

export interface FifoResult {
  openLots: Lot[];
  closings: Closing[];
  effects: Map<string, ExecutionEffect>;
  warnings: string[];
}

export function outcomeOf(e: Execution): CloseOutcome {
  if (!isOption(e.instrument)) return "closed";
  if (e.notes.includes("Ep")) return "expired";
  if (e.notes.includes("A")) return "assigned";
  if (e.notes.includes("Ex")) return "exercised";
  return "closed";
}

const ZERO = new Decimal(0);

interface Event {
  key: string;
  accountId: string;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  date: IsoDate;
  quantity: Decimal;
  netCash: Decimal;
  fxRateToBase: Decimal;
  outcome: CloseOutcome;
  transfer: PositionTransfer | null;
}

export function runFifo(
  executions: readonly Execution[],
  transfers: readonly PositionTransfer[] = [],
): FifoResult {
  const events: Event[] = [
    ...executions.map(
      (e): Event => ({
        key: e.key,
        accountId: e.accountId,
        instrument: e.instrument,
        dateTime: e.dateTime,
        date: e.tradeDate,
        quantity: e.quantity,
        netCash: e.netCash,
        fxRateToBase: e.fxRateToBase,
        outcome: outcomeOf(e),
        transfer: null,
      }),
    ),
    ...transfers.map(
      (t): Event => ({
        key: t.key,
        accountId: t.accountId,
        instrument: t.instrument,
        dateTime: t.dateTime,
        date: t.date,
        quantity: t.quantity,
        netCash: t.cost.neg(),
        fxRateToBase: t.fxRateToBase,
        outcome: "closed",
        transfer: t,
      }),
    ),
  ];

  const book = new Map<string, Lot[]>();
  const closings: Closing[] = [];
  const effects = new Map<string, ExecutionEffect>();
  const warnings: string[] = [];

  for (const ev of byDateTime(events)) {
    // Devisen (CASH) sind Barguthaben, keine Lots.
    if (ev.quantity.isZero() || ev.instrument.assetCategory === "CASH") continue;
    const bookKey = `${ev.accountId}|${ev.instrument.conid}`;
    const lots = book.get(bookKey) ?? [];
    book.set(bookKey, lots);

    const absQty = ev.quantity.abs();
    let remaining = absQty;
    const effect: ExecutionEffect = {
      closed: ZERO,
      opened: ZERO,
      realized: ZERO,
      realizedBase: ZERO,
    };

    // Schließen: Lots auf der Gegenseite in FIFO-Reihenfolge abbauen.
    while (remaining.gt(0) && lots.length > 0) {
      const lot = lots[0];
      if (!lot || lot.quantity.isNegative() === ev.quantity.isNegative()) break;
      const lotAbs = lot.quantity.abs();
      const take = Decimal.min(lotAbs, remaining);
      // Erst multiplizieren, dann teilen, damit glatte Beträge glatt bleiben.
      const whole = take.eq(lotAbs);
      const costPart = whole ? lot.cost : lot.cost.times(take).div(lotAbs);
      const costBasePart = whole ? lot.costBase : lot.costBase.times(take).div(lotAbs);

      if (ev.transfer) {
        // Übertrag ins andere Konto: Lot verlässt das Depot ohne Realisierung.
      } else {
        const proceedsPart = take.eq(absQty) ? ev.netCash : ev.netCash.times(take).div(absQty);
        const realized = proceedsPart.minus(costPart);
        const realizedBase = proceedsPart.times(ev.fxRateToBase).minus(costBasePart);
        closings.push({
          accountId: ev.accountId,
          instrument: lot.instrument,
          closeKey: ev.key,
          openKey: lot.openKey,
          openDateTime: lot.openDateTime,
          closeDateTime: ev.dateTime,
          closeDate: ev.date,
          side: lot.side,
          quantity: take,
          cost: costPart,
          proceeds: proceedsPart,
          realized,
          realizedBase,
          outcome: ev.outcome,
        });
        effect.realized = effect.realized.plus(realized);
        effect.realizedBase = effect.realizedBase.plus(realizedBase);
      }
      effect.closed = effect.closed.plus(take);

      lot.quantity = lot.quantity.isNegative() ? lot.quantity.plus(take) : lot.quantity.minus(take);
      lot.cost = lot.cost.minus(costPart);
      lot.costBase = lot.costBase.minus(costBasePart);
      remaining = remaining.minus(take);
      if (lot.quantity.isZero()) lots.shift();
    }

    // Rest eröffnet ein neues Lot.
    if (remaining.gt(0)) {
      if (ev.outcome !== "closed" && isOption(ev.instrument)) {
        warnings.push(
          `${ev.accountId} ${ev.instrument.symbol}: ${ev.outcome} ohne offene Position (${ev.key})`,
        );
      }
      if (ev.transfer?.direction === "OUT") {
        warnings.push(
          `${ev.accountId} ${ev.instrument.symbol}: Übertrag aus dem Depot ohne Bestand (${ev.key})`,
        );
      }
      const cost = remaining.eq(absQty)
        ? ev.netCash.neg()
        : ev.netCash.neg().times(remaining).div(absQty);
      const signed = ev.quantity.isNegative() ? remaining.neg() : remaining;
      lots.push({
        accountId: ev.accountId,
        instrument: ev.instrument,
        openKey: ev.key,
        openDateTime: ev.dateTime,
        side: signed.isNegative() ? "short" : "long",
        originalQuantity: signed,
        quantity: signed,
        cost,
        costBase: cost.times(ev.fxRateToBase),
        fromTransfer: ev.transfer != null,
      });
      effect.opened = remaining;
    }
    effects.set(ev.key, effect);
  }

  const openLots = [...book.values()].flat();
  return { openLots, closings, effects, warnings };
}

/** Offene Menge je Konto und conid aus den Lots. */
export function positionsFromLots(lots: readonly Lot[]): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const lot of lots) {
    const k = `${lot.accountId}|${lot.instrument.conid}`;
    out.set(k, (out.get(k) ?? ZERO).plus(lot.quantity));
  }
  return out;
}
