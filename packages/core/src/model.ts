import type { Decimal } from "decimal.js";
import type { CurrencyCode } from "./money.ts";

/**
 * Eingabemodell des Rechenkerns. Es ist unabhängig vom Flex-Parser und von
 * der Datenbank; der Adapter in `@vtj/flex` (`toCoreInput`) füllt es aus
 * geparsten Flex-Dateien bzw. aus den `raw`-Spalten der Faktentabellen.
 *
 * Alle Beträge sind Decimal in der Handelswährung des Instruments, sofern
 * nicht anders angegeben. Daten sind ISO-Strings (`yyyy-MM-dd`), Zeitpunkte
 * lokale Zeichenketten `yyyy-MM-ddTHH:mm:ss` wie von IBKR geliefert.
 */

export type IsoDate = string;
export type IsoDateTime = string;
export type PutCall = "P" | "C";

export interface InstrumentRef {
  conid: string;
  /** IBKR-Asset-Klasse: STK, OPT, FOP, FUT, CASH, ETF … */
  assetCategory: string;
  symbol: string;
  currency: CurrencyCode;
  multiplier: Decimal;
  strike: Decimal | null;
  expiry: IsoDate | null;
  putCall: PutCall | null;
  underlyingConid: string | null;
  underlyingSymbol: string | null;
}

/** Eine einzelne Ausführung (Flex `Trade` mit levelOfDetail EXECUTION). */
export interface Execution {
  /** ibkr_key der Ausführung (tradeID bzw. transactionID). */
  key: string;
  accountId: string;
  /** IBKR-Order-ID; Teilausführungen einer Order teilen sie. Null bei Buchungen. */
  orderId: string | null;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  tradeDate: IsoDate;
  /** Vorzeichenbehaftet: Kauf positiv, Verkauf negativ. */
  quantity: Decimal;
  price: Decimal;
  proceeds: Decimal;
  /** Vorzeichenbehaftet, Kosten negativ. */
  commission: Decimal;
  taxes: Decimal;
  /** proceeds + commission + taxes, Zufluss positiv. */
  netCash: Decimal;
  /** Kurs Handelswährung → Basiswährung des Kontos am Handelstag. */
  fxRateToBase: Decimal;
  /** Flex openCloseIndicator: "O", "C" oder "C;O". */
  openClose: string | null;
  /** Notes-Codes, z. B. ["A"], ["Ep"], ["Ex"], ["P"]. */
  notes: string[];
  transactionType: string | null;
  /** fifoPnlRealized von IBKR zum Abgleich. */
  ibkrRealized: Decimal | null;
  /**
   * Aus der Handelsbestätigung des laufenden Tages, noch nicht in der
   * Tagesabrechnung. Zählt in Positionen und Trades, nicht im Abgleich.
   */
  provisional?: boolean;
}

/** Wertpapierübertrag (Flex `Transfer` mit conid). Öffnet bzw. schließt Lots ohne Realisierung. */
export interface PositionTransfer {
  key: string;
  accountId: string;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  date: IsoDate;
  quantity: Decimal;
  /** Einstand in Handelswährung (positiv für Long); bei IBKR oft unvollständig. */
  cost: Decimal;
  fxRateToBase: Decimal;
  direction: "IN" | "OUT";
  /** Gegenkonto bei internen Überträgen (Unterkonten), sonst null. */
  counterpartyAccountId: string | null;
}

/**
 * Aktiensplit bzw. Zusammenlegung (Flex `CorporateAction` Typ FS/RS). IBKR
 * bucht die Mengenänderung je conid: bei gleicher conid eine Zeile mit der
 * zusätzlichen (bzw. wegfallenden) Stückzahl, bei neuer ISIN eine Zeile mit
 * minus Bestand auf der alten und eine mit dem neuen Bestand auf der neuen conid.
 */
export interface SplitInput {
  key: string;
  accountId: string;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  date: IsoDate;
  /** Mengenänderung, vorzeichenbehaftet. */
  quantity: Decimal;
  /** Gemeinsame Kennung der Zeilen einer Maßnahme (actionID), sonst null. */
  actionId: string | null;
  description: string | null;
}

export interface CashTransactionInput {
  key: string;
  accountId: string;
  /** IBKR-Typ, z. B. "Dividends", "Withholding Tax", "Deposits/Withdrawals". */
  type: string;
  description: string | null;
  date: IsoDate;
  dateTime: IsoDateTime;
  currency: CurrencyCode;
  amount: Decimal;
  fxRateToBase: Decimal | null;
  conid: string | null;
  symbol: string | null;
}

/** Bargeldübertrag (Flex `Transfer` ohne conid). */
export interface CashTransferInput {
  key: string;
  accountId: string;
  date: IsoDate;
  currency: CurrencyCode;
  /** Vorzeichenbehaftet, Zufluss positiv. */
  amount: Decimal;
  fxRateToBase: Decimal | null;
  counterpartyAccountId: string | null;
  internal: boolean;
}

export interface NavInput {
  accountId: string;
  date: IsoDate;
  /** Depotwert in Basiswährung. */
  total: Decimal;
  cash: Decimal | null;
}

export interface FxRateInput {
  date: IsoDate;
  from: CurrencyCode;
  to: CurrencyCode;
  rate: Decimal;
}

export interface OpenPositionInput {
  accountId: string;
  reportDate: IsoDate;
  instrument: InstrumentRef;
  quantity: Decimal;
  markPrice: Decimal | null;
  positionValue: Decimal | null;
  costBasisMoney: Decimal | null;
  fxRateToBase: Decimal | null;
}

export interface AccountInput {
  accountId: string;
  baseCurrency: CurrencyCode;
  /** Lot-Auswahl beim Schließen; Standard FIFO. */
  lotMethod?: LotMethod;
}

/**
 * Welches Lot beim Schließen zuerst abgebaut wird:
 * - "fifo": First-In, First-Out (steuerliche Sicht, wie IBKR)
 * - "lofo": Lowest-In, First-Out: das Lot mit dem niedrigsten Einstand je
 *   Stück zuerst (bei Short-Lots die niedrigste Prämie je Stück); für Trader,
 *   die mit Durchschnittspreisen arbeiten.
 */
export type LotMethod = "fifo" | "lofo";

export const LOT_METHODS: readonly LotMethod[] = ["fifo", "lofo"];

export interface CoreInput {
  accounts: AccountInput[];
  executions: Execution[];
  positionTransfers: PositionTransfer[];
  /** Aktiensplits; ändern Stückzahlen offener Lots ohne Realisierung. */
  splits?: SplitInput[];
  cashTransactions: CashTransactionInput[];
  cashTransfers: CashTransferInput[];
  navs: NavInput[];
  fxRates: FxRateInput[];
  openPositions: OpenPositionInput[];
  /** Hinweise aus dem Adapter, z. B. nicht verarbeitete Corporate Actions. */
  warnings: string[];
  /**
   * Vom Nutzer gesetzte Kampagnenanfänge ("Hier neue Position beginnen"):
   * Mit dieser Ausführung beginnt eine neue Kampagne, auch wenn noch Aktien
   * oder Optionen offen sind.
   */
  campaignStarts?: CampaignStart[];
}

export interface CampaignStart {
  accountId: string;
  /** ibkr_key der ersten Ausführung der Order, mit der die Kampagne beginnt. */
  executionKey: string;
}

export function isOption(i: InstrumentRef): boolean {
  return i.putCall != null && (i.assetCategory === "OPT" || i.assetCategory === "FOP");
}

/** Schlüssel des Basiswerts: conid der Aktie bzw. underlyingConid der Option. */
export function underlyingKey(i: InstrumentRef): string {
  if (isOption(i)) return i.underlyingConid ?? `sym:${i.underlyingSymbol ?? i.symbol}`;
  return i.conid;
}

export function underlyingSymbol(i: InstrumentRef): string {
  if (isOption(i)) return i.underlyingSymbol ?? i.symbol.split(/\s+/)[0] ?? i.symbol;
  return i.symbol;
}

/** Vergleich für die zeitliche Reihenfolge; bei Gleichstand bleibt die Eingabereihenfolge. */
export function byDateTime<T extends { dateTime: IsoDateTime }>(rows: readonly T[]): T[] {
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) =>
      a.row.dateTime < b.row.dateTime ? -1 : a.row.dateTime > b.row.dateTime ? 1 : a.i - b.i,
    )
    .map((x) => x.row);
}
