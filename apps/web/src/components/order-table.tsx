import {
  type CampaignStep,
  Decimal,
  isOption,
  isSyntheticExpiry,
  type OrderRow,
  underlyingKey,
} from "@vtj/core";
import Link from "next/link";
import { cashRowLabel, type DividendRow, isDividend, type TradeItem } from "@/lib/dividends";
import {
  displayDate,
  fmtExpiry,
  fmtNumber,
  fmtQuantity,
  fmtRelativeDate,
  fmtTime,
} from "@/lib/format";
import { orderRefKey } from "@/lib/journal";
import { EMPTY_TRADE, type Journal, noteKey } from "@/lib/journal-db";
import { convertSafe, type Portfolio } from "@/lib/portfolio";
import type { SortState } from "@/lib/sorting";
import { instrumentLabel, lotMethodLabel, positionHref } from "@/lib/view-helpers";
import { CampaignStartMenu } from "./campaign-start-menu";
import { ExpandableRows } from "./expandable-rows";
import { CommentField, MoodPicker } from "./journal-inputs";
import {
  RowSelect,
  type RowValues,
  SelectAll,
  SelectedSum,
  SelectionLabel,
  SelectionProvider,
} from "./selection";
import { HintTh, SortTh } from "./sort-header";
import {
  Amount,
  InstrumentPill,
  Pct,
  Pill,
  QuantityPill,
  rowClass,
  tableClass,
  td,
  th,
} from "./ui";

/** Menüeintrag "Hier neue Position beginnen" je Order (Detailseite). */
export interface CampaignStartOption {
  ibkrAccountId: string;
  executionKey: string;
  /** Mit dieser Order beginnt bereits eine manuell begonnene Kampagne. */
  active: boolean;
}

const HINTS = {
  aktion:
    "Buy/Sell mit ↗ eröffnend, ↘ schließend, ↕ beides; ⑂ Teilausführungen (aufklappbar). „vorläufig“: Trade von heute aus der Handelsbestätigung, bis die Tagesabrechnung ihn liefert. Verfallen, Zugeteilt und Ausgeübt sind Buchungen von IBKR. Dividenden: Cashflow netto, Quellensteuer unter Gebühren. Kommissionsanpassungen von IBKR als eigene Zeile.",
  cashflow: "Netto-Zu- bzw. -Abfluss der Order nach Gebühren in Handelswährung",
  gebuehren: "Gebühren der Order und je Aktie (Gebühren / (Kontrakte × Multiplikator))",
  rendite:
    "Cashflow pro Aktie = Netto-Prämie nach Gebühren / (Kontrakte × Multiplikator); Rendite Teilkapital = Cashflow pro Aktie / Strike",
  realisiert:
    "Realisierter Gewinn bzw. Verlust, den die Order beim Schließen erzielt, nach der Lot-Methode des Depots (unter Verbindungen)",
  stimmung: "Deine Stimmung zum Trade, 1 bis 10; Klick zum Ändern",
  gesamt: "Bestand der Position nach dieser Order: Aktien sowie Calls (C) und Puts (P)",
  summe:
    "Σ Cashflow der Kampagne bis einschließlich dieser Order, aufgeteilt in Optionen und Aktien",
  einstieg:
    "Effektiver Einstiegspreis nach dieser Order: (Einstand der Aktien − Netto-Prämien bis hierher) / Aktienanzahl",
  kaufwert: "Einstand der offenen Aktien-Lots nach dieser Order und je Aktie",
} as const;

const ZERO = new Decimal(0);

const ACTION: Record<OrderRow["action"], { label: string; cls: string }> = {
  buy: { label: "Buy", cls: "bg-raised text-ink" },
  sell: { label: "Sell", cls: "bg-raised text-ink" },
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
          className="text-warning"
          title="Die Verfalls- bzw. Zuteilungsbuchung fehlt in den IBKR-Daten; der Verfall wurde angenommen."
        >
          angenommen
        </span>
      ) : null}
      {linkedStock ? (
        <Pill className="bg-raised text-ink">{o.quantity.isNegative() ? "Sell" : "Buy"}</Pill>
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
      {o.executions.some((e) => e.provisional) ? (
        <span
          data-testid="provisional"
          className="rounded border border-warning/40 bg-warning/10 px-1 text-[10px] text-warning"
          title="Aus der Handelsbestätigung des laufenden Tages. Wird durch die Tagesabrechnung von IBKR ersetzt; bis dahin ohne Tageskurs und nicht im Abgleich."
        >
          vorläufig
        </span>
      ) : null}
    </span>
  );
}

interface ThProps {
  label: string;
  column: string;
  align?: "left" | "right" | "center";
  first?: "asc" | "desc";
  hint?: string;
}

/** Spaltenkopf der Trade-Liste: sortierbar, wenn die Seite sortiert. */
function OrderTh({
  sort,
  ...props
}: ThProps & {
  sort?: { state: SortState; param: string; params: Record<string, string | undefined> };
}) {
  return sort ? (
    <SortTh {...props} sort={sort.state} param={sort.param} params={sort.params} />
  ) : (
    <HintTh label={props.label} hint={props.hint} align={props.align} />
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
  sort,
  running,
  startMenu,
  testId = "order-table",
}: {
  /** Orders, auf der Seite Trades auch Dividenden. */
  orders: readonly TradeItem[];
  portfolio: Portfolio;
  today: string;
  journal: Journal;
  showSum?: boolean;
  /** Sortierbare Spaltenköpfe: Zustand, Parametername und übrige Suchparameter. */
  sort?: { state: SortState; param: string; params: Record<string, string | undefined> };
  /** Laufende Summen der Kampagne je Order-Schlüssel (Detailseite). */
  running?: Map<string, CampaignStep>;
  /** Menü "Hier neue Position beginnen" je Order-Schlüssel (Detailseite). */
  startMenu?: Map<string, CampaignStartOption>;
  testId?: string;
}) {
  let sumCash = ZERO;
  let sumFees = ZERO;
  let sumRealized = ZERO;
  let incomplete = false;
  let moodSum = 0;
  let moodCount = 0;
  const values: Record<string, RowValues> = {};
  for (const o of orders) {
    if (isDividend(o)) {
      const mood = journal.trades.get(noteKey("cash", o.refKey))?.mood;
      if (mood != null) {
        moodSum += mood;
        moodCount++;
      }
      const c = convertSafe(portfolio, o.netCash, o.currency, o.date);
      const t = convertSafe(portfolio, o.tax, o.currency, o.date);
      values[o.key] = {
        cash: c?.toString() ?? null,
        fees: t?.toString() ?? null,
        realized: "0",
        mood: mood == null ? null : String(mood),
      };
      if (c == null || t == null) incomplete = true;
      sumCash = sumCash.plus(c ?? ZERO);
      sumFees = sumFees.plus(t ?? ZERO);
      continue;
    }
    const mood = journal.trades.get(noteKey("order", orderRefKey(o)))?.mood;
    if (mood != null) {
      moodSum += mood;
      moodCount++;
    }
    const c = convertSafe(portfolio, o.netCash, o.instrument.currency, o.date);
    const f = convertSafe(portfolio, o.commission, o.instrument.currency, o.date);
    const r = convertSafe(portfolio, o.realized, o.instrument.currency, o.date);
    values[o.key] = {
      cash: c?.toString() ?? null,
      fees: f?.toString() ?? null,
      realized: r?.toString() ?? null,
      mood: mood == null ? null : String(mood),
    };
    if (c == null || f == null || r == null) incomplete = true;
    sumCash = sumCash.plus(c ?? ZERO);
    sumFees = sumFees.plus(f ?? ZERO);
    sumRealized = sumRealized.plus(r ?? ZERO);
  }
  const ccy = portfolio.currency;
  const money = { kind: "money", currency: ccy, converted: true } as const;
  const columns = 12 + (running ? 4 : 0) + (startMenu ? 1 : 0);
  return (
    <SelectionProvider values={values}>
      <div className="overflow-x-auto rounded border border-border bg-panel">
        <table className={tableClass} data-testid={testId}>
          <thead>
            <tr>
              <th className={`${th} w-6`}>
                <SelectAll />
              </th>
              <th className={th} aria-label="Aufklappen" />
              <OrderTh sort={sort} label="Symbol" column="symbol" />
              <OrderTh sort={sort} label="Datum" column="datum" first="desc" />
              <OrderTh sort={sort} label="Aktion" column="aktion" hint={HINTS.aktion} />
              <OrderTh sort={sort} label="Anzahl" column="anzahl" align="right" first="desc" />
              {running ? <HintTh label="Gesamtanzahl" hint={HINTS.gesamt} /> : null}
              <OrderTh
                sort={sort}
                label="Cashflow"
                column="cashflow"
                align="right"
                first="desc"
                hint={HINTS.cashflow}
              />
              <OrderTh
                sort={sort}
                label="Gebühren / pro Aktie"
                column="gebuehren"
                align="right"
                hint={HINTS.gebuehren}
              />
              <OrderTh
                sort={sort}
                label="Cashflow pro Aktie / Rendite Teilkapital"
                column="rendite"
                align="right"
                first="desc"
                hint={HINTS.rendite}
              />
              <OrderTh
                sort={sort}
                label={`Realisiert (${lotMethodLabel(portfolio)})`}
                column="realisiert"
                align="right"
                first="desc"
                hint={HINTS.realisiert}
              />
              {running ? (
                <>
                  <HintTh label="Σ Cashflow / Optionen / Aktien" hint={HINTS.summe} align="right" />
                  <HintTh
                    label="Effektiver Einstiegspreis / (nach Einbuchen)"
                    hint={HINTS.einstieg}
                    align="right"
                  />
                  <HintTh label="Ø Kaufwert / pro Aktie" hint={HINTS.kaufwert} align="right" />
                </>
              ) : null}
              <OrderTh
                sort={sort}
                label="Stimmung"
                column="stimmung"
                align="center"
                first="desc"
                hint={HINTS.stimmung}
              />
              <OrderTh sort={sort} label="Kommentar" column="kommentar" />
              {startMenu ? <th className={th} aria-label="Menü" /> : null}
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={columns} className={`${td} py-4 text-center text-muted`}>
                  Keine Trades im Zeitraum.
                </td>
              </tr>
            ) : null}
            {orders.map((o) => {
              if (isDividend(o)) {
                return (
                  <DividendTableRow
                    key={o.key}
                    d={o}
                    today={today}
                    journal={journal}
                    running={!!running}
                    startMenu={!!startMenu}
                  />
                );
              }
              const ccyT = o.instrument.currency;
              const noCash = o.netCash.isZero();
              const muted = noCash && isOption(o.instrument);
              const opt = isOption(o.instrument);
              const refKey = orderRefKey(o);
              const note = journal.trades.get(noteKey("order", refKey)) ?? EMPTY_TRADE;
              const details = o.partial
                ? o.executions.map((e) => (
                    <tr key={e.key} className="border-t border-border/50 bg-bg/60 text-muted">
                      <td className={td} />
                      <td className={td} />
                      <td className={td} />
                      <td className={td}>{fmtTime(e.dateTime) || e.tradeDate}</td>
                      <td className={td}>Teilausführung zu {fmtNumber(e.price, 2)}</td>
                      <td className={`${td} text-right`}>{fmtQuantity(e.quantity)}</td>
                      {running ? <td className={td} /> : null}
                      <td className={`${td} text-right`}>
                        <Amount value={e.netCash} currency={ccyT} />
                      </td>
                      <td className={`${td} text-right`}>
                        <Amount value={e.commission} currency={ccyT} dash />
                      </td>
                      <td colSpan={columns - (running ? 9 : 8)} />
                    </tr>
                  ))
                : null;
              const step = running?.get(o.key);
              const menu = startMenu?.get(o.key);
              return (
                <ExpandableRows
                  key={o.key}
                  className={`${rowClass} ${muted ? "text-muted" : ""} ${menu?.active ? "border-t-2 border-t-gold/60" : ""}`}
                  details={details}
                  select={<RowSelect id={o.key} label={instrumentLabel(o)} />}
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
                            <Link
                              href={positionHref(underlyingKey(o.instrument))}
                              className={muted ? "hover:text-ink" : "text-info hover:text-ink"}
                            >
                              {instrumentLabel(o)}
                            </Link>
                            {opt && o.instrument.expiry ? (
                              <div className="text-[11px] text-muted">
                                {fmtExpiry(o.instrument.expiry, today)}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={td}>
                        <div>{fmtRelativeDate(displayDate(o.dateTime, o.date), today)}</div>
                        <div className="text-[10px] text-muted">{fmtTime(o.dateTime)}</div>
                      </td>
                      <td className={td}>
                        <ActionCell o={o} />
                      </td>
                      <td className={`${td} text-right`}>{fmtQuantity(o.quantity)}</td>
                      {running ? (
                        <td className={td}>
                          {step ? (
                            <span className="inline-flex gap-1">
                              {!step.stock.isZero() ? (
                                <QuantityPill quantity={step.stock} putCall={null} />
                              ) : null}
                              {!step.calls.isZero() ? (
                                <QuantityPill quantity={step.calls} putCall="C" />
                              ) : null}
                              {!step.puts.isZero() ? (
                                <QuantityPill quantity={step.puts} putCall="P" />
                              ) : null}
                              {step.stock.isZero() && step.calls.isZero() && step.puts.isZero() ? (
                                <span className="text-muted">0</span>
                              ) : null}
                            </span>
                          ) : null}
                        </td>
                      ) : null}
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
                        ) : !opt && !o.quantity.isZero() && !o.netCash.isZero() ? (
                          // Aktien wie in der Referenz: Geldfluss je Aktie, ohne Rendite
                          <Amount value={o.netCash.div(o.quantity.abs())} currency={ccyT} />
                        ) : (
                          <span className="text-muted">-</span>
                        )}
                      </td>
                      <td className={`${td} text-right`}>
                        <Amount value={o.realized} currency={ccyT} dash />
                      </td>
                      {running ? (
                        <>
                          <td className={`${td} text-right`}>
                            {step ? (
                              <>
                                <Amount value={step.cashflow.total} currency={ccyT} /> /{" "}
                                <Amount value={step.cashflow.options} currency={ccyT} /> /{" "}
                                <Amount value={step.cashflow.stocks} currency={ccyT} />
                              </>
                            ) : null}
                          </td>
                          <td className={`${td} text-right`}>
                            {step?.effectiveCost ? (
                              <>
                                <Amount value={step.effectiveCost} currency={ccyT} />{" "}
                                <span className="text-muted">
                                  (<Amount value={step.avgCost} currency={ccyT} colored={false} />)
                                </span>
                              </>
                            ) : (
                              <span className="text-muted">-</span>
                            )}
                          </td>
                          <td className={`${td} text-right`}>
                            {step && !step.stock.isZero() ? (
                              <>
                                <Amount value={step.stockCost} currency={ccyT} /> /{" "}
                                <Amount value={step.avgCost} currency={ccyT} />
                              </>
                            ) : (
                              <span className="text-muted">- / -</span>
                            )}
                          </td>
                        </>
                      ) : null}
                      <td className={`${td} text-center text-ink`}>
                        <MoodPicker kind="order" refKey={refKey} initial={note.mood} />
                      </td>
                      <td className={`${td} text-ink`}>
                        <CommentField kind="order" refKey={refKey} initial={note.comment} />
                      </td>
                      {startMenu ? (
                        <td className={`${td} w-6 text-right`}>
                          {menu ? <CampaignStartMenu {...menu} /> : null}
                        </td>
                      ) : null}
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
                <td className={td} />
                <td className={td}>
                  <SelectionLabel />
                </td>
                <td colSpan={running ? 4 : 3} className={td}>
                  {incomplete ? (
                    <span className="text-[11px] font-normal text-warning">
                      Kurse fehlen, Summe unvollständig
                    </span>
                  ) : null}
                </td>
                <td className={`${td} text-right`}>
                  <SelectedSum column="cash" format={money}>
                    <Amount value={sumCash} currency={ccy} converted />
                  </SelectedSum>
                </td>
                <td className={`${td} text-right`}>
                  <SelectedSum column="fees" format={money}>
                    <Amount value={sumFees} currency={ccy} converted />
                  </SelectedSum>
                </td>
                <td className={td} />
                <td className={`${td} text-right`}>
                  <SelectedSum column="realized" format={money}>
                    <Amount value={sumRealized} currency={ccy} converted />
                  </SelectedSum>
                </td>
                {running ? <td colSpan={3} /> : null}
                <td className={`${td} text-center`} title="Durchschnitt der vergebenen Stimmungen">
                  <SelectedSum column="mood" format={{ kind: "mood" }}>
                    {moodCount > 0 ? `Ø ${fmtNumber(String(moodSum / moodCount), 1)}` : "k.A."}
                  </SelectedSum>
                </td>
                <td className={td} />
                {startMenu ? <td className={td} /> : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </SelectionProvider>
  );
}

/** Dividende in der Trade-Liste: Brutto, Quellensteuer als Gebühr, Netto als Cashflow. */
function DividendTableRow({
  d,
  today,
  journal,
  running,
  startMenu,
}: {
  d: DividendRow;
  today: string;
  journal: Journal;
  running: boolean;
  startMenu: boolean;
}) {
  const note = journal.trades.get(noteKey("cash", d.refKey)) ?? EMPTY_TRADE;
  const dash = <span className="text-muted">-</span>;
  return (
    <ExpandableRows
      className={rowClass}
      details={null}
      select={<RowSelect id={d.key} label={`${cashRowLabel(d)} ${d.symbol}`} />}
      cells={
        <>
          <td className={td}>
            <div className="flex items-center gap-2">
              <InstrumentPill assetCategory="STK" putCall={null} />
              {d.conid ? (
                <Link href={positionHref(d.conid)} className="text-info hover:text-ink">
                  {d.symbol}
                </Link>
              ) : (
                <span>{d.symbol}</span>
              )}
            </div>
          </td>
          <td className={td}>
            <div>{fmtRelativeDate(displayDate(d.dateTime, d.date), today)}</div>
            <div className="text-[10px] text-muted">{fmtTime(d.dateTime)}</div>
          </td>
          <td className={td}>
            <span className="inline-flex gap-1" title={d.description ?? undefined}>
              <Pill className="bg-info/15 text-info">{cashRowLabel(d)}</Pill>
            </span>
          </td>
          <td className={`${td} text-right`}>{dash}</td>
          {running ? <td className={td} /> : null}
          <td className={`${td} text-right`}>
            <Amount value={d.netCash} currency={d.currency} dash />
          </td>
          <td className={`${td} text-right`}>
            {d.tax.isZero() ? (
              dash
            ) : (
              <span title="einbehaltene Quellensteuer">
                <Amount value={d.tax} currency={d.currency} />
              </span>
            )}
          </td>
          {d.cashKind === "dividend" ? (
            <td className={`${td} text-right text-muted`} title="Brutto vor Quellensteuer">
              brutto <Amount value={d.gross} currency={d.currency} colored={false} />
            </td>
          ) : (
            <td className={`${td} text-right`}>{dash}</td>
          )}
          <td className={`${td} text-right`}>{dash}</td>
          {running ? <td colSpan={3} /> : null}
          <td className={`${td} text-center text-ink`}>
            <MoodPicker kind="cash" refKey={d.refKey} initial={note.mood} />
          </td>
          <td className={`${td} text-ink`}>
            <CommentField kind="cash" refKey={d.refKey} initial={note.comment} />
          </td>
          {startMenu ? <td className={td} /> : null}
        </>
      }
    />
  );
}
