import { buildCampaigns, type Campaign } from "./campaigns.ts";
import { missingExpirations } from "./expiry.ts";
import { type FifoResult, runFifo } from "./fifo.ts";
import type { CoreInput, Execution } from "./model.ts";
import { groupOrders, type OrderRow } from "./orders.ts";
import { type Reconciliation, reconcile } from "./reconcile.ts";

export interface Analysis {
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
  const fifo = expiries.executions.length
    ? runFifo(executions, input.positionTransfers, splits)
    : first;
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
  return {
    fifo,
    orders: groupOrders(executions, fifo.effects),
    campaigns: buildCampaigns({
      executions,
      transfers: input.positionTransfers,
      splits,
      fifo,
      marks,
      starts: input.campaignStarts,
    }),
    reconciliation: reconcile({
      executions,
      fifo,
      openPositions: input.openPositions,
    }),
    syntheticExpiries: expiries.executions,
    warnings: [...input.warnings, ...expiries.warnings, ...fifo.warnings],
  };
}
