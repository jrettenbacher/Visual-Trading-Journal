/**
 * Anonymisiert echte Flex-XML-Dateien, bevor sie als Fixture ins (öffentliche)
 * Repo dürfen. Arbeitet auf Textebene, damit Aufbau und Zahlen exakt erhalten
 * bleiben:
 *
 * - Kontonummern (U…, F…, I…, DU…) werden überall durch Platzhalter ersetzt,
 *   auch in Beschreibungen.
 * - Personenbezogene Attribute (Name, Adresse, E-Mail, Alias …) werden ersetzt.
 * - IBKR-IDs (tradeID, transactionID, Order-IDs …) werden fortlaufend neu
 *   nummeriert, Bezüge zwischen Zeilen und Dateien bleiben gleich.
 * - Beschreibungen von Ein- und Auszahlungen werden neutralisiert.
 *
 * Beträge, Kurse, Symbole und Daten bleiben unverändert, sonst ließen sich die
 * Berechnungen nicht gegen IBKR prüfen. Eine Instanz über mehrere Dateien
 * verwenden, damit die Zuordnung dateiübergreifend gleich bleibt.
 */

const ACCOUNT_RE = /\b(DU|DF|U|F|I)(\d{5,9})\b/g;

/** Attribute mit personenbezogenen Daten: werden vollständig ersetzt. */
const PII_ATTRS = new Set([
  "name",
  "acctAlias",
  "accountAlias",
  "accountName",
  "masterName",
  "alias",
  "firstName",
  "lastName",
  "fullName",
  "primaryEmail",
  "email",
  "phone",
  "street",
  "street2",
  "city",
  "state",
  "postalCode",
  "zip",
  "streetResidentialAddress",
  "street2ResidentialAddress",
  "cityResidentialAddress",
  "stateResidentialAddress",
  "postalCodeResidentialAddress",
  "countryResidentialAddress",
  "dateOfBirth",
  "taxId",
  "beneficiary",
  "accountRepName",
  "accountRepPhone",
  "orderReference",
  "traderID",
]);

/** IBKR-IDs: werden konsistent neu nummeriert. */
const ID_ATTRS = new Set([
  "tradeID",
  "transactionID",
  "ibOrderID",
  "ibExecID",
  "origTradeID",
  "origOrderID",
  "origTransactionID",
  "relatedTradeID",
  "relatedTransactionID",
  "brokerageOrderID",
  "exchOrderId",
  "extExecID",
  "actionID",
  "clientReference",
]);

const DEPOSIT_TYPES = new Set(["Deposits/Withdrawals", "Deposits & Withdrawals"]);

const ATTR_RE = /([A-Za-z_][\w.-]*)="([^"]*)"/g;
const ELEMENT_RE = /<([A-Za-z_][\w.-]*)(\s[^<>]*?)?(\/?)>/g;

export class FlexAnonymizer {
  private readonly accounts = new Map<string, string>();
  private readonly ids = new Map<string, string>();
  private nextAccount = 1;
  private nextId = 100_000_001;

  /** Ersetzt eine Kontonummer; der Präfix bleibt, damit Kontoarten erkennbar sind. */
  account(prefix: string, digits: string): string {
    const original = `${prefix}${digits}`;
    let mapped = this.accounts.get(original);
    if (!mapped) {
      // Platzhalter beginnen mit 0000, echte IBKR-Konten nicht; so kollidieren sie nie.
      mapped = `${prefix}${String(this.nextAccount++).padStart(7, "0")}`;
      this.accounts.set(original, mapped);
    }
    return mapped;
  }

  private id(value: string): string {
    if (value === "" || value === "0" || value === "-") return value;
    let mapped = this.ids.get(value);
    if (!mapped) {
      mapped = String(this.nextId++);
      this.ids.set(value, mapped);
    }
    return mapped;
  }

  private replaceAccounts(text: string): string {
    return text.replace(ACCOUNT_RE, (_m, prefix: string, digits: string) =>
      this.account(prefix, digits),
    );
  }

  anonymize(xml: string): string {
    // Erst alle Kontonummern sammeln, damit die Nummerierung nicht von der
    // Reihenfolge der Attribute abhängt.
    for (const m of xml.matchAll(/accountId="([A-Z]{1,2})(\d{5,9})"/g)) {
      this.account(m[1] as string, m[2] as string);
    }

    const out = xml.replace(
      ELEMENT_RE,
      (whole, tag: string, attrPart: string | undefined, close: string) => {
        if (!attrPart) return whole;
        const isDeposit = (() => {
          const t = /\stype="([^"]*)"/.exec(attrPart);
          return tag === "CashTransaction" && t !== null && DEPOSIT_TYPES.has(t[1] as string);
        })();
        const attrs = attrPart.replace(ATTR_RE, (_m, key: string, value: string) => {
          let v: string;
          if (value === "") v = value;
          else if (PII_ATTRS.has(key)) v = "Anonymisiert";
          else if (ID_ATTRS.has(key)) v = this.id(value);
          else if (key === "description" && isDeposit) v = "Einzahlung/Auszahlung";
          else if (key === "queryName") v = "Activity";
          else v = this.replaceAccounts(value);
          return `${key}="${v}"`;
        });
        return `<${tag}${attrs}${close}>`;
      },
    );

    this.assertClean(out);
    return out;
  }

  /** Sicherheitsnetz: keine ursprüngliche Kontonummer darf übrig bleiben. */
  private assertClean(xml: string): void {
    const placeholders = new Set(this.accounts.values());
    for (const original of this.accounts.keys()) {
      if (!placeholders.has(original) && xml.includes(original)) {
        throw new Error("Anonymisierung unvollständig: ursprüngliche Kontonummer gefunden");
      }
    }
  }

  /** Anzahl ersetzter Konten und IDs, für die Ausgabe des Skripts (ohne Originalwerte). */
  stats(): { accounts: number; ids: number } {
    return { accounts: this.accounts.size, ids: this.ids.size };
  }
}
