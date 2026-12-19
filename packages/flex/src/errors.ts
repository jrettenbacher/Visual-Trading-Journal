/**
 * Fehlercodes des Flex Web Service (Stand Dezember 2026).
 * https://www.interactivebrokers.com/campus/ibkr-api-page/flex-web-service/#error-codes
 */

/** Bericht wird noch erstellt: GetStatement später wiederholen. */
export const STATEMENT_IN_PROGRESS = "1019";

/** Für den angefragten Zeitraum gibt es keinen Bericht (z. B. vor Kontoeröffnung). */
export const STATEMENT_NOT_AVAILABLE = "1003";

/** Zu viele Anfragen für diesen Token (1 pro Sekunde, 10 pro Minute). */
export const RATE_LIMITED = "1018";

/** Vorübergehende Fehler: nach einer Pause erneut versuchen. */
const TRANSIENT = new Set([
  "1001",
  "1004",
  "1005",
  "1006",
  "1007",
  "1008",
  "1009",
  "1018",
  "1019",
  "1021",
]);

/** Fehler, bei denen ein erneuter Versuch nichts bringt; der Nutzer muss handeln. */
const PERMANENT_HINTS: Record<string, string> = {
  "1003": "Bericht für diesen Zeitraum nicht verfügbar",
  "1010": "Legacy-Query: bitte als Activity Flex Query neu anlegen",
  "1011": "Dienst für dieses Konto nicht verfügbar",
  "1012": "Token abgelaufen: im Client Portal einen neuen Token erzeugen",
  "1013": "IP-Adresse nicht für diesen Token freigegeben",
  "1014": "Query ist ungültig",
  "1015": "Token ist ungültig",
  "1016": "Konto ist ungültig",
  "1017": "Referenzcode ist ungültig",
  "1020": "Ungültige Anfrage oder Anfrage nicht validierbar",
};

export function isTransientCode(code: string): boolean {
  return TRANSIENT.has(code);
}

/** Basisklasse; `transient` sagt, ob ein späterer Versuch Erfolg haben kann. */
export class FlexError extends Error {
  readonly code: string | null;
  readonly transient: boolean;

  constructor(message: string, code: string | null, transient: boolean) {
    super(message);
    this.name = "FlexError";
    this.code = code;
    this.transient = transient;
  }

  static fromCode(code: string, ibkrMessage: string | undefined): FlexError {
    const hint = PERMANENT_HINTS[code];
    const text = [hint, ibkrMessage].filter(Boolean).join(" – ") || "Unbekannter Fehler";
    return new FlexError(`Flex-Fehler ${code}: ${text}`, code, isTransientCode(code));
  }
}
