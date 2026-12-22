/**
 * Vertrag zwischen Web-App und Worker für Flex-Importe über pg-boss.
 * Die Web-App legt nur Jobs an; mit IBKR spricht ausschließlich der Worker.
 */
export const FLEX_SYNC_QUEUE = "flex-sync";

export type FlexSyncMode =
  /** Letzte Tage nachladen (täglicher Lauf und Knopf "Aktualisieren"). */
  | "daily"
  /** Historie seit Kontoeröffnung in 365-Tage-Blöcken; setzt nach Abbruch fort. */
  | "backfill"
  /** Nur Handelsbestätigungen des laufenden Tages (vorläufige Trades). */
  | "confirms";

export interface FlexSyncJob {
  connectionId: string;
  mode: FlexSyncMode;
  trigger: "schedule" | "user" | "test";
}

/**
 * pg-boss-Optionen der Warteschlange: je Verbindung (singletonKey) läuft
 * höchstens ein Job, und höchstens einer wartet ("stately"). Ein zweiter
 * Auftrag, solange einer wartet, wird verworfen (send liefert null). Nach einem vorübergehenden
 * Fehler (IBKR nicht erreichbar, Bericht nach 5 Versuchen nicht fertig) folgt
 * ein neuer Versuch nach einer Stunde.
 */
export const FLEX_SYNC_QUEUE_OPTIONS = {
  policy: "stately",
  retryLimit: 2,
  retryDelay: 3_600,
  expireInSeconds: 3 * 3_600,
} as const;
