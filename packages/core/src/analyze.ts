import { buildCampaigns, type Campaign } from "./campaigns.ts";
import { type FifoResult, runFifo } from "./fifo.ts";
import type { CoreInput } from "./model.ts";
import { groupOrders, type OrderRow } from "./orders.ts";
import { type Reconciliation, reconcile } from "./reconcile.ts";

export interface Analysis {
  fifo: FifoResult;
  orders: OrderRow[];
  campaigns: Campaign[];
  reconciliation: Reconciliation;
  warnings: string[];
}

/** Rechnet FIFO, Trade-Liste, Kampagnen und den Abgleich mit IBKR in einem Durchgang. */
export function analyze(input: CoreInput): Analysis {
  const fifo = runFifo(input.executions, input.positionTransfers);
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
    orders: groupOrders(input.executions, fifo.effects),
    campaigns: buildCampaigns({
      executions: input.executions,
      transfers: input.positionTransfers,
      fifo,
      marks,
    }),
    reconciliation: reconcile({
      executions: input.executions,
      fifo,
      openPositions: input.openPositions,
    }),
    warnings: [...input.warnings, ...fifo.warnings],
  };
}
