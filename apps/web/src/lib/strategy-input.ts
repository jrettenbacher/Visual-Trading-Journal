/** Eingaben zu Strategien; ohne Datenbank, auch für Client-Komponenten. */

export const STRATEGY_LIMITS = {
  name: 60,
  summary: 500,
  documentation: 100_000,
  docUrl: 500,
} as const;

export interface StrategyInput {
  name: string;
  summary: string | null;
  documentation: string | null;
  docUrl: string | null;
}

/** Prüft das Formular; Texte werden nie still gekürzt. */
export function parseStrategyInput(form: Pick<FormData, "get">): {
  input: StrategyInput;
  errors: Record<string, string>;
} {
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
  };
  const input = {
    name: text("name").replace(/\s+/g, " "),
    summary: text("summary") || null,
    documentation: text("documentation") || null,
    docUrl: text("docUrl") || null,
  };
  const errors: Record<string, string> = {};
  if (!input.name) errors.name = "Bitte einen Namen angeben.";
  for (const k of ["name", "summary", "documentation", "docUrl"] as const) {
    if ((input[k]?.length ?? 0) > STRATEGY_LIMITS[k]) {
      errors[k] = `Höchstens ${STRATEGY_LIMITS[k].toLocaleString("de-DE")} Zeichen.`;
    }
  }
  if (input.docUrl && !errors.docUrl && !/^https:\/\/[^\s]+$/i.test(input.docUrl)) {
    errors.docUrl = "Der Link muss mit https:// beginnen.";
  }
  return { input, errors };
}

/** Gültiges Kalenderdatum (JJJJ-MM-TT) oder null. */
export function parseSince(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : null;
}
