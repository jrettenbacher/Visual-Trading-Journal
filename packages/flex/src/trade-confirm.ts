import { XMLParser } from "fast-xml-parser";
import { parseFlexDate } from "./dates.ts";
import { FlexParseError, hashAttrs, parseRawRow, type Trade } from "./parser.ts";

/**
 * Handelsbestätigungs-Flex-Query (Trade Confirmation, Typ "TCF"). Sie liefert
 * die Ausführungen des laufenden Tages, bevor die Kontoumsatz-Query sie am
 * nächsten Morgen enthält. Die App zeigt sie vorläufig an; sobald die
 * Tagesabrechnung denselben Tag abdeckt, gilt nur noch sie.
 *
 * Die Felder heißen teils anders als in der Kontoumsatz-Query (orderID statt
 * ibOrderID, price statt tradePrice, commission statt ibCommission …).
 * `confirmToTradeAttrs` bildet sie auf die Trade-Attribute ab, damit der
 * Rechenkern sie wie jede andere Ausführung liest.
 */

type Attrs = Record<string, string>;

export interface TradeConfirmRow {
  /** tradeID; dieselbe ID trägt die Ausführung später in der Kontoumsatz-Query. */
  key: string;
  accountId: string;
  tradeDate: string | null;
  conid: string;
  /** Attribute wie geliefert. */
  raw: Attrs;
}

export interface TradeConfirmReport {
  queryName: string | null;
  confirms: TradeConfirmRow[];
  /** Zeilen, die keine Ausführung sind (Symbolzusammenfassung, Order). */
  skipped: number;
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

function attrsOf(node: Node): Attrs {
  const out: Attrs = {};
  for (const [k, v] of Object.entries(node)) if (typeof v === "string") out[k] = v;
  return out;
}

function children(node: Node | undefined, name: string): Node[] {
  const v = node?.[name];
  return Array.isArray(v) ? (v as Node[]) : [];
}

export function parseTradeConfirmXml(input: string): TradeConfirmReport {
  let doc: Node;
  try {
    doc = xml.parse(input) as Node;
  } catch (err) {
    throw new FlexParseError(`XML nicht lesbar: ${(err as Error).message}`);
  }
  const root = children(doc, "FlexQueryResponse")[0];
  if (!root) throw new FlexParseError("Keine FlexQueryResponse gefunden");
  const rootAttrs = attrsOf(root);
  if (rootAttrs.type && rootAttrs.type !== "TCF") {
    throw new FlexParseError(
      `Query-Typ ${rootAttrs.type} ist keine Handelsbestätigungs-Flex-Query (erwartet TCF)`,
    );
  }

  const confirms: TradeConfirmRow[] = [];
  let skipped = 0;
  for (const container of children(root, "FlexStatements")) {
    for (const stmt of children(container, "FlexStatement")) {
      const stmtAccount = attrsOf(stmt).accountId;
      for (const section of children(stmt, "TradeConfirms")) {
        for (const [element, rows] of Object.entries(section)) {
          if (!Array.isArray(rows)) continue;
          for (const node of rows as Node[]) {
            const a = attrsOf(node);
            const level = (a.levelOfDetail ?? "").toUpperCase();
            if (element !== "TradeConfirm" || (level !== "" && level !== "EXECUTION")) {
              skipped++;
              continue;
            }
            const accountId = a.accountId?.trim() || stmtAccount;
            const conid = a.conid?.trim();
            if (!accountId || !conid) {
              throw new FlexParseError("TradeConfirm ohne accountId oder conid");
            }
            const key = a.tradeID?.trim() || a.execID?.trim() || hashAttrs(a);
            let tradeDate: string | null;
            try {
              tradeDate = parseFlexDate(a.tradeDate) ?? parseFlexDate(a.dateTime?.slice(0, 8));
            } catch (err) {
              throw new FlexParseError(`TradeConfirm ${key}: ${(err as Error).message}`);
            }
            confirms.push({ key, accountId, tradeDate, conid, raw: { ...a, accountId } });
          }
        }
      }
    }
  }
  return { queryName: rootAttrs.queryName ?? null, confirms, skipped };
}

/** Feldnamen der Handelsbestätigung → Feldnamen der Kontoumsatz-Query (Trade). */
const RENAMED: Record<string, string> = {
  orderID: "ibOrderID",
  execID: "ibExecID",
  price: "tradePrice",
  amount: "tradeMoney",
  commission: "ibCommission",
  commissionCurrency: "ibCommissionCurrency",
  tax: "taxes",
  settleDate: "settleDateTarget",
};

const PASSED = [
  "accountId",
  "conid",
  "assetCategory",
  "symbol",
  "description",
  "currency",
  "isin",
  "listingExchange",
  "multiplier",
  "strike",
  "expiry",
  "putCall",
  "underlyingConid",
  "underlyingSymbol",
  "underlyingListingExchange",
  "tradeID",
  "origTradeID",
  "transactionType",
  "tradeDate",
  "dateTime",
  "reportDate",
  "buySell",
  "quantity",
  "proceeds",
  "netCash",
  "orderType",
  "exchange",
  "levelOfDetail",
] as const;

function negate(v: string): string {
  return v.startsWith("-") ? v.slice(1) : `-${v}`;
}

/**
 * Bildet eine Handelsbestätigung auf Trade-Attribute ab. Menge: Kauf positiv,
 * Verkauf negativ (wie in der Kontoumsatz-Query). Der Code der Bestätigung
 * ("O", "C;P" …) liefert Eröffnung/Schließung und die Notes. Den Kurs zur
 * Basiswährung kennt die Bestätigung nicht; er kommt als `fxRateToBase` dazu.
 */
export function confirmToTradeAttrs(raw: Attrs, fxRateToBase?: string | null): Attrs {
  const out: Attrs = {};
  for (const k of PASSED) if (raw[k] != null) out[k] = raw[k];
  for (const [from, to] of Object.entries(RENAMED)) if (raw[from] != null) out[to] = raw[from];

  const qty = (out.quantity ?? "").trim().replaceAll(",", "");
  const sell = (out.buySell ?? "").trim().toUpperCase().startsWith("SELL");
  if (qty && qty !== "0") {
    const negative = qty.startsWith("-");
    out.quantity = sell !== negative ? negate(qty) : qty;
  }

  const codes = (raw.code ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean);
  const openClose = codes.filter((c) => c === "O" || c === "C");
  out.openCloseIndicator = openClose.join(";");
  out.notes = codes.filter((c) => c !== "O" && c !== "C").join(";");
  if (fxRateToBase) out.fxRateToBase = fxRateToBase;
  return out;
}

/** Liest eine gespeicherte Handelsbestätigung als Trade (gleiches Schema wie beim Import). */
export function confirmAsTrade(key: string, raw: Attrs, fxRateToBase?: string | null): Trade {
  return parseRawRow("Trade", key, confirmToTradeAttrs(raw, fxRateToBase)) as Trade;
}
