import { buildCampaigns, type Campaign } from "./campaigns.ts";
import { missingExpirations } from "./expiry.ts";
import { type FifoResult, runFifo } from "./fifo.ts";
import type { CoreInput, Execution } from "./model.ts";
import { groupOrders, type OrderRow } from "./orders.ts";
import { type Reconciliation, reconcile } from "./reconcile.ts";

export interface Analysis {
  /** Lots und Schließungen nach der Lot-Methode je Depot (Standard FIFO). */
  fifo: FifoResult;
  orders: OrderRow[];
  campaigns: Campaign[];
  reconciliation: Reconciliation;
  /** Vom Rechenkern ergänzte Verfallsbuchungen (fehlten in den IBKR-Daten). */
  syntheticExpiries: Execution[];
  warnings: string[];
}

/** Rechnet FIFO, Trade-Liste, Kampagnen und den Abgleich mit IBKR in einem Durchgang. */
export function analyze(input: CoreInput): Analysis {
  // Optionen, die laut FIFO nach ihrem Verfallstag noch offen wären, fehlt
  // die Verfalls- bzw. Zuteilungsbuchung: als verfallen schließen.
  const splits = input.splits ?? [];
  const first = runFifo(input.executions, input.positionTransfers, splits);
  const expiries = missingExpirations({
    openLots: first.openLots,
    openPositions: input.openPositions,
    navs: input.navs,
  });
  const executions = expiries.executions.length
    ? [...input.executions, ...expiries.executions]
    : input.executions;
  const strictFifo = expiries.executions.length
    ? runFifo(executions, input.positionTransfers, splits)
    : first;
  // Depots mit LOFO: eigene Lot-Rechnung für die Anzeige. Der Abgleich mit
  // IBKR (fifoPnlRealized) bleibt bei FIFO.
  const methods = new Map(
    input.accounts.filter((a) => a.lotMethod === "lofo").map((a) => [a.accountId, a.lotMethod]),
  ) as Map<string, "lofo">;
  const fifo =
    methods.size > 0 ? runFifo(executions, input.positionTransfers, splits, methods) : strictFifo;
  // Der Abgleich vergleicht mit den IBKR-Positionen der letzten
  // Tagesabrechnung; vorläufige Ausführungen danach zählen dort nicht.
  const settled = executions.filter((e) => !e.provisional);
  const reconcileFifo =
    settled.length === executions.length
      ? strictFifo
      : runFifo(settled, input.positionTransfers, splits);
  const latest = new Map<string, string>();
  for (const p of input.openPositions) {
    const cur = latest.get(p.accountId);
    if (!cur || p.reportDate > cur) latest.set(p.accountId, p.reportDate);
  }
  const marks = new Map(
    input.openPositions
      .filter((p) => p.positionValue != null && latest.get(p.accountId) === p.reportDate)
      .map((p) => [`${p.accountId}|${p.instrument.conid}`, p.positionValue ?? p.quantity]),
  );
  // Trade-Liste wie IBKR und die Referenz-App: Prämien zugeteilter Optionen
  // stecken im Einstand bzw. Erlös der Aktie. Positionen und Kampagnen
  // rechnen weiter mit dem Einstand zum Strike.
  const tradeFifo = runFifo(executions, input.positionTransfers, splits, methods, {
    premiumIntoStock: true,
  });
  return {
    fifo,
    orders: groupOrders(executions, tradeFifo.effects),
    campaigns: buildCampaigns({
      executions,
      transfers: input.positionTransfers,
      splits,
      fifo,
      marks,
      starts: input.campaignStarts,
    }),
    reconciliation: reconcile({
      executions: settled,
      fifo: reconcileFifo,
      openPositions: input.openPositions,
    }),
    syntheticExpiries: expiries.executions,
    warnings: [...input.warnings, ...expiries.warnings, ...fifo.warnings],
  };
}
