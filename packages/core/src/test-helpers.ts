import { Decimal } from "decimal.js";
import type { Execution, InstrumentRef } from "./model.ts";

/** Bausteine für synthetische Testdaten (nur Tests). */

export function stock(symbol: string, conid: string, currency = "USD"): InstrumentRef {
  return {
    conid,
    assetCategory: "STK",
    symbol,
    currency,
    multiplier: new Decimal(1),
    strike: null,
    expiry: null,
    putCall: null,
    underlyingConid: null,
    underlyingSymbol: null,
  };
}

export function option(
  underlying: InstrumentRef,
  conid: string,
  putCall: "P" | "C",
  strike: string,
  expiry: string,
  multiplier = "100",
): InstrumentRef {
  return {
    conid,
    assetCategory: "OPT",
    symbol: `${underlying.symbol} ${expiry} ${strike} ${putCall}`,
    currency: underlying.currency,
    multiplier: new Decimal(multiplier),
    strike: new Decimal(strike),
    expiry,
    putCall,
    underlyingConid: underlying.conid,
    underlyingSymbol: underlying.symbol,
  };
}

let seq = 0;

/** Ausführung mit netCash = −Menge × Preis × Multiplikator + Gebühr. */
export function exec(
  instrument: InstrumentRef,
  dateTime: string,
  quantity: string,
  price: string,
  opts: {
    commission?: string;
    orderId?: string | null;
    notes?: string[];
    accountId?: string;
    key?: string;
    fx?: string;
    ibkrRealized?: string;
  } = {},
): Execution {
  seq += 1;
  const q = new Decimal(quantity);
  const proceeds = q.neg().times(price).times(instrument.multiplier);
  const commission = new Decimal(opts.commission ?? "0");
  return {
    key: opts.key ?? `t${seq}`,
    accountId: opts.accountId ?? "U1",
    orderId: opts.orderId === undefined ? `o${seq}` : opts.orderId,
    instrument,
    dateTime,
    tradeDate: dateTime.slice(0, 10),
    quantity: q,
    price: new Decimal(price),
    proceeds,
    commission,
    taxes: new Decimal(0),
    netCash: proceeds.plus(commission),
    fxRateToBase: new Decimal(opts.fx ?? "1"),
    openClose: null,
    notes: opts.notes ?? [],
    transactionType: null,
    ibkrRealized: opts.ibkrRealized ? new Decimal(opts.ibkrRealized) : null,
  };
}
