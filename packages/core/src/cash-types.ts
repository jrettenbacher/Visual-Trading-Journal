import type { Decimal } from "decimal.js";

/**
 * Feste Zuordnung der IBKR-Typen aus Cash Transactions zu deutschen
 * Bezeichnungen und Kategorien für den Bereich Bar und Rendite & Cashflow.
 */

export type CashCategory =
  | "deposit"
  | "withdrawal"
  | "dividend"
  | "tax"
  | "interest-received"
  | "interest-paid"
  | "fee"
  | "commission-adjustment"
  | "transfer"
  | "other";

export const CASH_CATEGORY_LABEL: Record<CashCategory, string> = {
  deposit: "Einzahlung",
  withdrawal: "Auszahlung",
  dividend: "Dividende",
  tax: "Steuern",
  "interest-received": "Zinsgutschrift",
  "interest-paid": "Zinszahlung",
  fee: "Gebühr",
  "commission-adjustment": "Kommissionsanpassung",
  transfer: "Transfer",
  other: "Andere",
};

const BY_TYPE: Record<string, CashCategory | ((amount: Decimal) => CashCategory)> = {
  "deposits/withdrawals": (a) => (a.isNegative() ? "withdrawal" : "deposit"),
  "deposits & withdrawals": (a) => (a.isNegative() ? "withdrawal" : "deposit"),
  dividends: "dividend",
  "payment in lieu of dividends": "dividend",
  "withholding tax": "tax",
  "871(m) withholding": "tax",
  "broker interest received": "interest-received",
  "bond interest received": "interest-received",
  "broker interest paid": "interest-paid",
  "bond interest paid": "interest-paid",
  "other fees": "fee",
  "broker fees": "fee",
  "advisor fees": "fee",
  "commission adjustments": "commission-adjustment",
  "internal transfers": "transfer",
};

export interface CashClassification {
  category: CashCategory;
  label: string;
  /** true, wenn der IBKR-Typ unbekannt ist (Anzeige als "Andere" mit Warnung). */
  unknown: boolean;
}

export function classifyCashTransaction(type: string, amount: Decimal): CashClassification {
  const rule = BY_TYPE[type.trim().toLowerCase()];
  if (!rule) return { category: "other", label: CASH_CATEGORY_LABEL.other, unknown: true };
  const category = typeof rule === "function" ? rule(amount) : rule;
  return { category, label: CASH_CATEGORY_LABEL[category], unknown: false };
}

/** Ein- und Auszahlungen sind externe Geldflüsse für die Rendite (TWR). */
export function isExternalFlow(category: CashCategory): boolean {
  return category === "deposit" || category === "withdrawal";
}
