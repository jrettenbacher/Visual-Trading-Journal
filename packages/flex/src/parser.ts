import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { parseFlexDate, parseFlexDateTime } from "./dates.ts";

/**
 * Parser für Activity-Flex-XML (FlexQueryResponse). Jede Zeile wird gegen ein
 * zod-Schema geprüft. Beträge bleiben Strings (Decimal-tauglich, nie number).
 * Alle Attribute bleiben zusätzlich roh erhalten (`raw`); Felder, die das
 * Schema nicht kennt, landen in `unknownFields`, damit neue IBKR-Felder
 * auffallen, ohne dass Daten verloren gehen.
 */

type Attrs = Record<string, string>;

// ---------------------------------------------------------------- Feldtypen

const DECIMAL_RE = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

const optText = z
  .string()
  .optional()
  .transform((v) => (v == null || v.trim() === "" ? null : v.trim()));

const optDecimal = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (v == null) return null;
    const t = v.trim().replaceAll(",", "");
    if (t === "" || t === "--" || t.toUpperCase() === "N/A") return null;
    if (!DECIMAL_RE.test(t)) {
      ctx.addIssue({ code: "custom", message: `keine Zahl: "${v}"` });
      return z.NEVER;
    }
    return t;
  });

const optDate = z
  .string()
  .optional()
  .transform((v, ctx) => {
    try {
      return parseFlexDate(v);
    } catch (err) {
      ctx.addIssue({ code: "custom", message: (err as Error).message });
      return z.NEVER;
    }
  });

const optDateTime = z
  .string()
  .optional()
  .transform((v, ctx) => {
    try {
      return parseFlexDateTime(v);
    } catch (err) {
      ctx.addIssue({ code: "custom", message: (err as Error).message });
      return z.NEVER;
    }
  });

const reqText = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1));

const reqDate = optDate.pipe(z.string());

// ---------------------------------------------------------------- Schemas

const instrumentFields = {
  conid: reqText,
  assetCategory: optText,
  symbol: optText,
  description: optText,
  currency: optText,
  isin: optText,
  listingExchange: optText,
  multiplier: optDecimal,
  strike: optDecimal,
  expiry: optDate,
  putCall: optText,
  underlyingConid: optText,
  underlyingSymbol: optText,
  underlyingListingExchange: optText,
};

const accountInfoSchema = z.object({
  accountId: reqText,
  acctAlias: optText,
  currency: optText,
  name: optText,
  accountType: optText,
  customerType: optText,
  masterName: optText,
  dateOpened: optDate,
  dateFunded: optDate,
  dateClosed: optDate,
});

const securityInfoSchema = z.object(instrumentFields);

const tradeSchema = z.object({
  ...instrumentFields,
  accountId: reqText,
  tradeID: optText,
  transactionID: optText,
  ibOrderID: optText,
  ibExecID: optText,
  origTradeID: optText,
  levelOfDetail: optText,
  transactionType: optText,
  tradeDate: optDate,
  dateTime: optDateTime,
  settleDateTarget: optDate,
  reportDate: optDate,
  buySell: optText,
  openCloseIndicator: optText,
  quantity: optDecimal,
  tradePrice: optDecimal,
  tradeMoney: optDecimal,
  proceeds: optDecimal,
  taxes: optDecimal,
  ibCommission: optDecimal,
  ibCommissionCurrency: optText,
  netCash: optDecimal,
  closePrice: optDecimal,
  cost: optDecimal,
  fifoPnlRealized: optDecimal,
  mtmPnl: optDecimal,
  fxRateToBase: optDecimal,
  notes: optText,
  orderType: optText,
  exchange: optText,
});

const closedLotSchema = z.object({
  ...instrumentFields,
  accountId: reqText,
  tradeID: optText,
  transactionID: optText,
  levelOfDetail: optText,
  tradeDate: optDate,
  dateTime: optDateTime,
  openDateTime: optDateTime,
  buySell: optText,
  quantity: optDecimal,
  tradePrice: optDecimal,
  cost: optDecimal,
  fifoPnlRealized: optDecimal,
  fxRateToBase: optDecimal,
  notes: optText,
});

const optionEventSchema = z.object({
  ...instrumentFields,
  accountId: reqText,
  date: optDate,
  transactionType: optText,
  quantity: optDecimal,
  tradePrice: optDecimal,
  markPrice: optDecimal,
  proceeds: optDecimal,
  commisionsAndTax: optDecimal,
  costBasis: optDecimal,
  realizedPnl: optDecimal,
  mtmPnl: optDecimal,
  tradeID: optText,
  fxRateToBase: optDecimal,
});

const cashTransactionSchema = z.object({
  accountId: reqText,
  conid: optText,
  symbol: optText,
  assetCategory: optText,
  currency: reqText,
  fxRateToBase: optDecimal,
  type: optText,
  description: optText,
  amount: optDecimal.pipe(z.string()),
  dateTime: optDateTime,
  settleDate: optDate,
  reportDate: optDate,
  exDate: optDate,
  transactionID: optText,
  actionID: optText,
  levelOfDetail: optText,
  code: optText,
});

const corporateActionSchema = z.object({
  ...instrumentFields,
  accountId: reqText,
  actionID: optText,
  transactionID: optText,
  type: optText,
  actionDescription: optText,
  levelOfDetail: optText,
  reportDate: optDate,
  dateTime: optDateTime,
  quantity: optDecimal,
  amount: optDecimal,
  proceeds: optDecimal,
  value: optDecimal,
  fifoPnlRealized: optDecimal,
  fxRateToBase: optDecimal,
  code: optText,
});

const transferSchema = z.object({
  ...instrumentFields,
  /** Bargeldüberträge haben keine conid. */
  conid: optText,
  accountId: reqText,
  transactionID: optText,
  type: optText,
  direction: optText,
  date: optDate,
  dateTime: optDateTime,
  quantity: optDecimal,
  transferPrice: optDecimal,
  positionAmount: optDecimal,
  positionAmountInBase: optDecimal,
  cashTransfer: optDecimal,
  account: optText,
  accountName: optText,
  fxRateToBase: optDecimal,
});

const openPositionSchema = z.object({
  ...instrumentFields,
  accountId: reqText,
  reportDate: reqDate,
  levelOfDetail: optText,
  side: optText,
  position: optDecimal.pipe(z.string()),
  markPrice: optDecimal,
  positionValue: optDecimal,
  openPrice: optDecimal,
  costBasisPrice: optDecimal,
  costBasisMoney: optDecimal,
  fifoPnlUnrealized: optDecimal,
  percentOfNAV: optDecimal,
  fxRateToBase: optDecimal,
  openDateTime: optDateTime,
});

const navSchema = z.object({
  accountId: reqText,
  reportDate: reqDate,
  currency: optText,
  cash: optDecimal,
  stock: optDecimal,
  options: optDecimal,
  bonds: optDecimal,
  funds: optDecimal,
  interestAccruals: optDecimal,
  dividendAccruals: optDecimal,
  total: optDecimal.pipe(z.string()),
  totalLong: optDecimal,
  totalShort: optDecimal,
});

const changeInNavSchema = z.object({
  accountId: reqText,
  currency: optText,
  fromDate: optDate,
  toDate: optDate,
  startingValue: optDecimal,
  endingValue: optDecimal,
  mtm: optDecimal,
  realized: optDecimal,
  depositsWithdrawals: optDecimal,
  dividends: optDecimal,
  withholdingTax: optDecimal,
  interest: optDecimal,
  commissions: optDecimal,
  twr: optDecimal,
});

const conversionRateSchema = z.object({
  reportDate: reqDate,
  fromCurrency: reqText,
  toCurrency: reqText,
  rate: optDecimal.pipe(z.string()),
});

// ---------------------------------------------------------------- Typen

export type AccountInfo = z.infer<typeof accountInfoSchema>;
export type Instrument = z.infer<typeof securityInfoSchema>;

interface RowMeta {
  /** Stabiler Schlüssel für Upserts: IBKR-ID, sonst Hash über alle Attribute. */
  key: string;
  raw: Attrs;
}

export type Trade = z.infer<typeof tradeSchema> & RowMeta;
export type ClosedLot = z.infer<typeof closedLotSchema> & RowMeta;
export type OptionEvent = z.infer<typeof optionEventSchema> & RowMeta;
export type CashTransaction = z.infer<typeof cashTransactionSchema> & RowMeta;
export type CorporateAction = z.infer<typeof corporateActionSchema> & RowMeta;
export type Transfer = z.infer<typeof transferSchema> & RowMeta;
export type OpenPosition = z.infer<typeof openPositionSchema> & RowMeta;
export type NavRow = z.infer<typeof navSchema> & RowMeta;
export type ChangeInNav = z.infer<typeof changeInNavSchema> & RowMeta;
export type ConversionRate = z.infer<typeof conversionRateSchema> & RowMeta;

export interface FlexStatement {
  accountId: string;
  fromDate: string | null;
  toDate: string | null;
  whenGenerated: string | null;
  accountInfo: AccountInfo | null;
  instruments: Instrument[];
  trades: Trade[];
  /**
   * Vorläufige Ausführungen aus der Handelsbestätigungs-Query (laufender Tag).
   * Der Rechenkern übernimmt sie nur, wenn `trades` dieselbe tradeID nicht hat.
   */
  provisionalTrades?: Trade[];
  closedLots: ClosedLot[];
  optionEvents: OptionEvent[];
  cashTransactions: CashTransaction[];
  corporateActions: CorporateAction[];
  transfers: Transfer[];
  openPositions: OpenPosition[];
  navs: NavRow[];
  changeInNav: ChangeInNav | null;
  conversionRates: ConversionRate[];
}

export interface FlexReport {
  queryName: string | null;
  type: string | null;
  statements: FlexStatement[];
  /** Je Abschnitt die Attribute, die das Schema nicht kennt (bleiben in `raw`). */
  unknownFields: Record<string, string[]>;
  /** Elemente, die der Parser nicht auswertet, mit Anzahl. */
  skippedElements: Record<string, number>;
}

// ---------------------------------------------------------------- Rohzeilen

const ROW_SCHEMAS = {
  Trade: tradeSchema,
  Transfer: transferSchema,
  CashTransaction: cashTransactionSchema,
  CorporateAction: corporateActionSchema,
  OpenPosition: openPositionSchema,
  EquitySummaryByReportDateInBase: navSchema,
} as const;

export type RawRowSection = keyof typeof ROW_SCHEMAS;
export type RawRow<S extends RawRowSection> = z.infer<(typeof ROW_SCHEMAS)[S]> & RowMeta;

/**
 * Prüft eine gespeicherte Rohzeile (Spalte `raw` der Faktentabellen) mit
 * demselben Schema wie beim Import. So rechnet der Rechenkern aus der
 * Datenbank mit genau denselben Feldern wie aus einer Flex-Datei.
 */
export function parseRawRow<S extends RawRowSection>(
  section: S,
  key: string,
  raw: Attrs,
): RawRow<S> {
  const result = ROW_SCHEMAS[section].safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new FlexParseError(`${section} ${key}: ungültige Zeile (${issues})`);
  }
  return { ...(result.data as z.infer<(typeof ROW_SCHEMAS)[S]>), key, raw } as RawRow<S>;
}

// ---------------------------------------------------------------- Hilfen

export class FlexParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlexParseError";
  }
}

/** Kurzer, stabiler Hash über alle Attribute (Reihenfolge egal). */
export function hashAttrs(attrs: Attrs): string {
  const canonical = JSON.stringify(
    Object.keys(attrs)
      .sort()
      .map((k) => [k, attrs[k]]),
  );
  return `h:${createHash("sha256").update(canonical).digest("hex").slice(0, 32)}`;
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
  processEntities: true,
  isArray: (_name, _jpath, _isLeaf, isAttribute) => !isAttribute,
});

type Node = Record<string, unknown>;

/**
 * Zwei Zeilen mit gleichem Schlüssel (z. B. zwei inhaltsgleiche Lots) dürfen
 * nicht zu einer verschmelzen: ab der zweiten wird `#2`, `#3` … angehängt.
 * Die Reihenfolge in der Datei ist stabil, also auch die Schlüssel.
 */
function disambiguateKeys<T extends RowMeta>(rows: T[]): T[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const n = (seen.get(row.key) ?? 0) + 1;
    seen.set(row.key, n);
    return n === 1 ? row : { ...row, key: `${row.key}#${n}` };
  });
}

function attrsOf(node: Node): Attrs {
  const out: Attrs = {};
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function children(node: Node | undefined, name: string): Node[] {
  const v = node?.[name];
  return Array.isArray(v) ? (v as Node[]) : [];
}

function first(node: Node | undefined, name: string): Node | undefined {
  return children(node, name)[0];
}

interface SectionSpec<S extends z.ZodObject> {
  name: string;
  schema: S;
  key: (row: z.infer<S>, attrs: Attrs) => string;
}

// ---------------------------------------------------------------- Parser

export function parseFlexXml(input: string): FlexReport {
  let doc: Node;
  try {
    doc = xml.parse(input) as Node;
  } catch (err) {
    throw new FlexParseError(`XML nicht lesbar: ${(err as Error).message}`);
  }
  const root = first(doc, "FlexQueryResponse");
  if (!root) throw new FlexParseError("Keine FlexQueryResponse gefunden");
  const rootAttrs = attrsOf(root);
  if (rootAttrs.type && rootAttrs.type !== "AF") {
    throw new FlexParseError(
      `Query-Typ ${rootAttrs.type} wird nicht unterstützt, bitte eine Activity Flex Query verwenden`,
    );
  }

  const unknown = new Map<string, Set<string>>();
  const skipped = new Map<string, number>();
  const known = new Map<string, Set<string>>();

  function parseRow<S extends z.ZodObject>(spec: SectionSpec<S>, node: Node): z.infer<S> & RowMeta {
    const attrs = attrsOf(node);
    let shape = known.get(spec.name);
    if (!shape) {
      shape = new Set(Object.keys(spec.schema.shape));
      known.set(spec.name, shape);
    }
    for (const k of Object.keys(attrs)) {
      if (!shape.has(k)) {
        const set = unknown.get(spec.name) ?? new Set<string>();
        set.add(k);
        unknown.set(spec.name, set);
      }
    }
    const result = spec.schema.safeParse(attrs);
    if (!result.success) {
      const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new FlexParseError(`${spec.name}: ungültige Zeile (${issues})`);
    }
    const row = result.data as z.infer<S>;
    return { ...row, key: spec.key(row, attrs), raw: attrs };
  }

  const handled = new Set<string>(["AccountInformation", "ChangeInNAV"]);

  function section<S extends z.ZodObject>(
    stmt: Node,
    container: string,
    element: string,
    spec: SectionSpec<S>,
  ): (z.infer<S> & RowMeta)[] {
    handled.add(`${container}/${element}`);
    const out: (z.infer<S> & RowMeta)[] = [];
    for (const c of children(stmt, container)) {
      for (const node of children(c, element)) out.push(parseRow(spec, node));
    }
    return disambiguateKeys(out);
  }

  /** Zählt Elemente, die der Parser (noch) nicht auswertet, z. B. Order-Zeilen in Trades. */
  function countSkipped(stmt: Node): void {
    for (const [container, value] of Object.entries(stmt)) {
      if (!Array.isArray(value) || handled.has(container)) continue;
      for (const c of value as Node[]) {
        const elements = Object.entries(c).filter(([, v]) => Array.isArray(v));
        if (elements.length === 0) continue;
        for (const [element, rows] of elements) {
          const path = `${container}/${element}`;
          if (handled.has(path)) continue;
          skipped.set(path, (skipped.get(path) ?? 0) + (rows as unknown[]).length);
        }
      }
    }
  }

  const withHash = <S extends z.ZodObject>(
    name: string,
    schema: S,
    idFn?: (row: z.infer<S>) => string | null | undefined,
  ): SectionSpec<S> => ({
    name,
    schema,
    key: (row, attrs) => idFn?.(row) ?? hashAttrs(attrs),
  });

  const statements: FlexStatement[] = [];
  for (const container of children(root, "FlexStatements")) {
    for (const stmt of children(container, "FlexStatement")) {
      const sa = attrsOf(stmt);
      if (!sa.accountId) throw new FlexParseError("FlexStatement ohne accountId");

      const infoNode = first(stmt, "AccountInformation");
      const accountInfo = infoNode
        ? parseRow(withHash("AccountInformation", accountInfoSchema), infoNode)
        : null;

      const trades = section(
        stmt,
        "Trades",
        "Trade",
        withHash("Trade", tradeSchema, (r) => r.tradeID ?? r.transactionID),
      );
      const closedLots = section(stmt, "Trades", "Lot", withHash("Lot", closedLotSchema));
      const securities = section(
        stmt,
        "SecuritiesInfo",
        "SecurityInfo",
        withHash("SecurityInfo", securityInfoSchema, (r) => r.conid),
      );
      const openPositions = section(
        stmt,
        "OpenPositions",
        "OpenPosition",
        withHash("OpenPosition", openPositionSchema, (r) =>
          r.levelOfDetail === "LOT" ? null : `${r.reportDate}|${r.conid}|${r.side ?? ""}`,
        ),
      );

      // Instrumente aus SecuritiesInfo, ergänzt um Angaben aus Trades und Positionen.
      const instruments = new Map<string, Instrument>();
      const pickInstrument = (r: Instrument): Instrument => ({
        conid: r.conid,
        assetCategory: r.assetCategory,
        symbol: r.symbol,
        description: r.description,
        currency: r.currency,
        isin: r.isin,
        listingExchange: r.listingExchange,
        multiplier: r.multiplier,
        strike: r.strike,
        expiry: r.expiry,
        putCall: r.putCall,
        underlyingConid: r.underlyingConid,
        underlyingSymbol: r.underlyingSymbol,
        underlyingListingExchange: r.underlyingListingExchange,
      });
      for (const r of securities) instruments.set(r.conid, pickInstrument(r));
      for (const r of [...trades, ...openPositions]) {
        if (!instruments.has(r.conid)) instruments.set(r.conid, pickInstrument(r));
      }

      const changeNode = first(stmt, "ChangeInNAV");
      const statement: FlexStatement = {
        accountId: sa.accountId,
        fromDate: parseFlexDate(sa.fromDate),
        toDate: parseFlexDate(sa.toDate),
        whenGenerated: parseFlexDateTime(sa.whenGenerated),
        accountInfo,
        instruments: [...instruments.values()],
        trades,
        closedLots,
        optionEvents: section(
          stmt,
          "OptionEAE",
          "OptionEAE",
          withHash("OptionEAE", optionEventSchema),
        ),
        cashTransactions: section(
          stmt,
          "CashTransactions",
          "CashTransaction",
          withHash("CashTransaction", cashTransactionSchema, (r) => r.transactionID),
        ),
        corporateActions: section(
          stmt,
          "CorporateActions",
          "CorporateAction",
          withHash("CorporateAction", corporateActionSchema, (r) => r.transactionID),
        ),
        transfers: section(
          stmt,
          "Transfers",
          "Transfer",
          withHash("Transfer", transferSchema, (r) => r.transactionID),
        ),
        openPositions,
        navs: section(
          stmt,
          "EquitySummaryInBase",
          "EquitySummaryByReportDateInBase",
          withHash("EquitySummaryByReportDateInBase", navSchema, (r) => r.reportDate),
        ),
        changeInNav: changeNode
          ? parseRow(
              withHash("ChangeInNAV", changeInNavSchema, (r) => `${r.fromDate}|${r.toDate}`),
              changeNode,
            )
          : null,
        conversionRates: section(
          stmt,
          "ConversionRates",
          "ConversionRate",
          withHash(
            "ConversionRate",
            conversionRateSchema,
            (r) => `${r.reportDate}|${r.fromCurrency}|${r.toCurrency}`,
          ),
        ),
      };
      countSkipped(stmt);
      statements.push(statement);
    }
  }

  if (statements.length === 0) throw new FlexParseError("Die Datei enthält kein FlexStatement");

  return {
    queryName: rootAttrs.queryName ?? null,
    type: rootAttrs.type ?? null,
    statements,
    unknownFields: Object.fromEntries([...unknown.entries()].map(([k, v]) => [k, [...v].sort()])),
    skippedElements: Object.fromEntries(skipped),
  };
}
