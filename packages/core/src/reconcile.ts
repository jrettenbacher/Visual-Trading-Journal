import { Decimal } from "decimal.js";
import { type FifoResult, positionsFromLots } from "./fifo.ts";
import type { Execution, OpenPositionInput } from "./model.ts";

/**
 * Abgleich mit IBKR: berechnete Positionen gegen Open Positions und
 * berechnetes FIFO gegen fifoPnlRealized je Ausführung. Abweichungen
 * erscheinen später als Warnung am Depot.
 */

export interface PositionDiff {
  accountId: string;
  conid: string;
  symbol: string;
  computed: Decimal;
  ibkr: Decimal;
}

export interface RealizedDiff {
  accountId: string;
  key: string;
  symbol: string;
  computed: Decimal;
  ibkr: Decimal;
}

export interface Reconciliation {
  /** Stichtag der verglichenen Open Positions je Konto. */
  asOf: Map<string, string>;
  positions: PositionDiff[];
  realized: RealizedDiff[];
  ok: boolean;
}

const ZERO = new Decimal(0);

export function reconcile(params: {
  executions: readonly Execution[];
  fifo: FifoResult;
  openPositions: readonly OpenPositionInput[];
  /** Erlaubte Abweichung beim realisierten Ergebnis (Rundung bei IBKR). */
  tolerance?: Decimal;
}): Reconciliation {
  const tolerance = params.tolerance ?? new Decimal("0.01");

  // Je Konto nur den letzten Stichtag vergleichen, und nur Ausführungen bis dahin.
  const asOf = new Map<string, string>();
  for (const p of params.openPositions) {
    const cur = asOf.get(p.accountId);
    if (!cur || p.reportDate > cur) asOf.set(p.accountId, p.reportDate);
  }

  const computed = positionsFromLots(params.fifo.openLots);
  const ibkr = new Map<string, { qty: Decimal; symbol: string }>();
  for (const p of params.openPositions) {
    if (p.reportDate !== asOf.get(p.accountId)) continue;
    const k = `${p.accountId}|${p.instrument.conid}`;
    const cur = ibkr.get(k);
    ibkr.set(k, {
      qty: (cur?.qty ?? ZERO).plus(p.quantity),
      symbol: p.instrument.symbol,
    });
  }
  const symbols = new Map(
    params.fifo.openLots.map((l) => [`${l.accountId}|${l.instrument.conid}`, l.instrument.symbol]),
  );

  const positions: PositionDiff[] = [];
  for (const k of new Set([...computed.keys(), ...ibkr.keys()])) {
    const [accountId = "", conid = ""] = k.split("|");
    if (!asOf.has(accountId)) continue;
    const c = computed.get(k) ?? ZERO;
    const i = ibkr.get(k)?.qty ?? ZERO;
    if (!c.eq(i)) {
      positions.push({
        accountId,
        conid,
        symbol: ibkr.get(k)?.symbol ?? symbols.get(k) ?? conid,
        computed: c,
        ibkr: i,
      });
    }
  }

  const realized: RealizedDiff[] = [];
  for (const e of params.executions) {
    if (e.ibkrRealized == null || e.instrument.assetCategory === "CASH") continue;
    const eff = params.fifo.effects.get(e.key);
    const c = eff?.realized ?? ZERO;
    if (c.minus(e.ibkrRealized).abs().gt(tolerance)) {
      realized.push({
        accountId: e.accountId,
        key: e.key,
        symbol: e.instrument.symbol,
        computed: c,
        ibkr: e.ibkrRealized,
      });
    }
  }

  return { asOf, positions, realized, ok: positions.length === 0 && realized.length === 0 };
}
