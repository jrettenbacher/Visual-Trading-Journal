import { Decimal, isOption, isSyntheticExpiry, type OrderRow } from "@vtj/core";
import { fmtExpiry, fmtNumber, fmtQuantity, fmtRelativeDate, fmtTime } from "@/lib/format";
import { orderRefKey } from "@/lib/journal";
import { EMPTY_TRADE, type Journal, noteKey } from "@/lib/journal-db";
import { convertSafe, type Portfolio } from "@/lib/portfolio";
import { instrumentLabel } from "@/lib/view-helpers";
import { ExpandableRows } from "./expandable-rows";
import { CommentField, MoodPicker } from "./journal-inputs";
import { Amount, InstrumentPill, Pct, Pill, rowClass, tableClass, td, th } from "./ui";

const ZERO = new Decimal(0);

const ACTION: Record<OrderRow["action"], { label: string; cls: string }> = {
  buy: { label: "Buy", cls: "bg-white/10 text-gray-200" },
  sell: { label: "Sell", cls: "bg-white/10 text-gray-200" },
  expired: { label: "Verfallen", cls: "bg-gain/15 text-gain" },
  assigned: { label: "Zugeteilt", cls: "bg-loss/20 text-loss" },
  exercised: { label: "Ausgeübt", cls: "bg-loss/20 text-loss" },
};

function ActionCell({ o }: { o: OrderRow }) {
  const a = ACTION[o.action];
  const linkedStock =
    (o.action === "assigned" || o.action === "exercised") && !isOption(o.instrument);
  return (
    <span className="inline-flex gap-1">
      <Pill className={a.cls}>{a.label}</Pill>
      {o.executions.some(isSyntheticExpiry) ? (
        <span
          className="text-amber-300"
          title="Die Verfalls- bzw. Zuteilungsbuchung fehlt in den IBKR-Daten; der Verfall wurde angenommen."
        >
          angenommen
        </span>
      ) : null}
      {linkedStock ? (
        <Pill className="bg-white/10 text-gray-200">
          {o.quantity.isNegative() ? "Sell" : "Buy"}
        </Pill>
      ) : null}
      {o.action === "buy" || o.action === "sell" ? (
        <span
          className="text-muted"
          title={
            o.direction === "open"
              ? "eröffnend"
              : o.direction === "close"
                ? "schließend"
                : "schließend und eröffnend"
          }
        >
          {o.direction === "open" ? "↗" : o.direction === "close" ? "↘" : "↕"}
        </span>
      ) : null}
      {o.partial ? (
        <span className="text-muted" title={`${o.executions.length} Teilausführungen`}>
          ⑂
        </span>
      ) : null}
    </span>
  );
}

/**
 * Trade-Liste: eine Zeile je Order, Teilausführungen aufklappbar. Beträge in
 * Handelswährung, die Summenzeile in der Anzeigewährung (Kurs des Handelstags).
 */
export function OrderTable({
  orders,
  portfolio,
  today,
  journal,
  showSum = true,
}: {
  orders: OrderRow[];
  portfolio: Portfolio;
  today: string;
  journal: Journal;
  showSum?: boolean;
}) {
  let sumCash = ZERO;
  let sumFees = ZERO;
  let sumRealized = ZERO;
  let incomplete = false;
  let moodSum = 0;
  let moodCount = 0;
  for (const o of orders) {
    const mood = journal.trades.get(noteKey("order", orderRefKey(o)))?.mood;
    if (mood != null) {
      moodSum += mood;
      moodCount++;
    }
    const c = convertSafe(portfolio, o.netCash, o.instrument.currency, o.date);
    const f = convertSafe(portfolio, o.commission, o.instrument.currency, o.date);
    const r = convertSafe(portfolio, o.realized, o.instrument.currency, o.date);
    if (c == null || f == null || r == null) incomplete = true;
    sumCash = sumCash.plus(c ?? ZERO);
    sumFees = sumFees.plus(f ?? ZERO);
    sumRealized = sumRealized.plus(r ?? ZERO);
  }
  const ccy = portfolio.currency;
  return (
    <div className="overflow-x-auto rounded border border-border bg-panel">
      <table className={tableClass} data-testid="order-table">
        <thead>
          <tr>
            <th className={th} aria-label="Aufklappen" />
            <th className={th}>Symbol</th>
            <th className={th}>Datum</th>
            <th className={th}>Aktion</th>
            <th className={`${th} text-right`}>Anzahl</th>
            <th className={`${th} text-right`}>Cashflow</th>
            <th className={`${th} text-right`}>Gebühren / pro Aktie</th>
            <th className={`${th} text-right`}>Cashflow pro Aktie / Rendite Teilkapital</th>
            <th className={`${th} text-right`}>Realisiert (FIFO)</th>
            <th className={`${th} text-center`}>Stimmung</th>
            <th className={th}>Kommentar</th>
          </tr>
        </thead>
        <tbody>
          {orders.length === 0 ? (
            <tr>
              <td colSpan={11} className={`${td} py-4 text-center text-muted`}>
                Keine Trades im Zeitraum.
              </td>
            </tr>
          ) : null}
          {orders.map((o) => {
            const ccyT = o.instrument.currency;
            const noCash = o.netCash.isZero();
            const muted = noCash && isOption(o.instrument);
            const opt = isOption(o.instrument);
            const refKey = orderRefKey(o);
            const note = journal.trades.get(noteKey("order", refKey)) ?? EMPTY_TRADE;
            const details = o.partial
              ? o.executions.map((e) => (
                  <tr key={e.key} className="border-t border-border/50 bg-black/20 text-muted">
                    <td className={td} />
                    <td className={td} />
                    <td className={td}>{fmtTime(e.dateTime) || e.tradeDate}</td>
                    <td className={td}>Teilausführung zu {fmtNumber(e.price, 2)}</td>
                    <td className={`${td} text-right`}>{fmtQuantity(e.quantity)}</td>
                    <td className={`${td} text-right`}>
                      <Amount value={e.netCash} currency={ccyT} />
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={e.commission} currency={ccyT} dash />
                    </td>
                    <td colSpan={4} />
                  </tr>
                ))
              : null;
            return (
              <ExpandableRows
                key={o.key}
                className={`${rowClass} ${muted ? "text-muted" : ""}`}
                details={details}
                cells={
                  <>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        <InstrumentPill
                          assetCategory={o.instrument.assetCategory}
                          putCall={o.instrument.putCall}
                          muted={muted}
                        />
                        <div>
                          <div className={muted ? "" : "text-accent"}>{instrumentLabel(o)}</div>
                          {opt && o.instrument.expiry ? (
                            <div className="text-[11px] text-muted">
                              {fmtExpiry(o.instrument.expiry, today)}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className={td}>
                      <div>{fmtRelativeDate(o.date, today)}</div>
                      <div className="text-[10px] text-muted">{fmtTime(o.dateTime)}</div>
                    </td>
                    <td className={td}>
                      <ActionCell o={o} />
                    </td>
                    <td className={`${td} text-right`}>{fmtQuantity(o.quantity)}</td>
                    <td className={`${td} text-right`}>
                      <Amount value={o.netCash} currency={ccyT} dash />
                    </td>
                    <td className={`${td} text-right`}>
                      {o.commission.isZero() ? (
                        <span className="text-muted">-</span>
                      ) : (
                        <>
                          <Amount value={o.commission} currency={ccyT} />
                          {" / "}
                          <Amount value={o.commissionPerShare?.neg() ?? null} currency={ccyT} />
                        </>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      {o.cashflowPerShare && opt ? (
                        <>
                          <Amount value={o.cashflowPerShare} currency={ccyT} />
                          {" / "}
                          <Pct value={o.yieldOnStrike} />
                        </>
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      <Amount value={o.realized} currency={ccyT} dash />
                    </td>
                    <td className={`${td} text-center text-gray-200`}>
                      <MoodPicker kind="order" refKey={refKey} initial={note.mood} />
                    </td>
                    <td className={`${td} text-gray-200`}>
                      <CommentField kind="order" refKey={refKey} initial={note.comment} />
                    </td>
                  </>
                }
              />
            );
          })}
        </tbody>
        {showSum && orders.length > 0 ? (
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <td className={td} />
              <td className={td}>Summe</td>
              <td colSpan={3} className={td}>
                {incomplete ? (
                  <span className="text-[11px] font-normal text-amber-300">
                    Kurse fehlen, Summe unvollständig
                  </span>
                ) : null}
              </td>
              <td className={`${td} text-right`}>
                <Amount value={sumCash} currency={ccy} converted />
              </td>
              <td className={`${td} text-right`}>
                <Amount value={sumFees} currency={ccy} converted />
              </td>
              <td className={td} />
              <td className={`${td} text-right`}>
                <Amount value={sumRealized} currency={ccy} converted />
              </td>
              <td className={`${td} text-center`} title="Durchschnitt der vergebenen Stimmungen">
                {moodCount > 0 ? `Ø ${fmtNumber(String(moodSum / moodCount), 1)}` : "k.A."}
              </td>
              <td className={td} />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
