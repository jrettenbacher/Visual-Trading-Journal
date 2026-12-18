import { XMLParser } from "fast-xml-parser";
import { type DateRange, toFlexDate } from "./dates.ts";
import { FlexError, isTransientCode, STATEMENT_IN_PROGRESS } from "./errors.ts";
import { type RateLimiter, realSleep, type Sleep } from "./rate-limit.ts";

/**
 * Client für den Flex Web Service v3: SendRequest liefert einen Referenzcode,
 * GetStatement holt damit die XML-Datei. Jede HTTP-Anfrage holt vorher eine
 * Freigabe beim RateLimiter (Schlüssel = Flex-Verbindung, weil IBKR je Token
 * drosselt).
 */

export const FLEX_BASE_URL =
  "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";

export const FLEX_USER_AGENT = "VisualTradingJournal/1.0";

export interface FlexClientOptions {
  limiter: RateLimiter;
  fetch?: typeof fetch;
  sleep?: Sleep;
  baseUrl?: string;
  userAgent?: string;
  /** Wartezeiten zwischen Versuchen; die Länge + 1 ist die Zahl der Versuche je Schritt. */
  backoffMs?: readonly number[];
  timeoutMs?: number;
}

export interface FetchStatementRequest {
  token: string;
  queryId: string;
  /** Schlüssel für die Drosselung, z. B. die ID der Flex-Verbindung. */
  limiterKey: string;
  /** Ohne Zeitraum gilt der in der Query eingestellte Zeitraum. */
  range?: DateRange;
}

export interface FetchedStatement {
  xml: string;
  referenceCode: string;
  /** Anzahl HTTP-Anfragen, nur für Protokoll und Tests. */
  requests: number;
}

/** 5, 10, 20, 40 Sekunden: insgesamt 5 Versuche je Schritt. */
export const DEFAULT_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000] as const;

const responseParser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });

interface StatusResponse {
  status: string;
  referenceCode?: string;
  url?: string;
  errorCode?: string;
  errorMessage?: string;
}

export function parseStatusResponse(body: string): StatusResponse {
  const doc = responseParser.parse(body) as {
    FlexStatementResponse?: Record<string, unknown>;
  };
  const r = doc.FlexStatementResponse;
  if (!r) throw new FlexError("Unerwartete Antwort vom Flex Web Service", null, true);
  const str = (v: unknown) => (v == null ? undefined : String(v).trim());
  return {
    status: str(r.Status) ?? "",
    referenceCode: str(r.ReferenceCode),
    url: str(r.Url),
    errorCode: str(r.ErrorCode),
    errorMessage: str(r.ErrorMessage),
  };
}

function isStatement(body: string): boolean {
  return /<FlexQueryResponse[\s>]/.test(body.slice(0, 2_000));
}

export class FlexClient {
  private readonly limiter: RateLimiter;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: Sleep;
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly backoffMs: readonly number[];
  private readonly timeoutMs: number;

  constructor(options: FlexClientOptions) {
    this.limiter = options.limiter;
    this.fetchFn = options.fetch ?? fetch;
    this.sleep = options.sleep ?? realSleep;
    this.baseUrl = options.baseUrl ?? FLEX_BASE_URL;
    this.userAgent = options.userAgent ?? FLEX_USER_AGENT;
    this.backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  async fetchStatement(req: FetchStatementRequest): Promise<FetchedStatement> {
    let requests = 0;
    const get = async (url: URL): Promise<string> => {
      await this.limiter.acquire(req.limiterKey);
      requests++;
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          headers: { "User-Agent": this.userAgent, Accept: "application/xml" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        throw new FlexError(`Netzwerkfehler: ${(err as Error).message}`, null, true);
      }
      const body = await res.text();
      if (!res.ok) throw new FlexError(`HTTP ${res.status} vom Flex Web Service`, null, true);
      return body;
    };

    // Schritt 1: Bericht anfordern.
    const sendUrl = new URL(`${this.baseUrl}/SendRequest`);
    sendUrl.searchParams.set("t", req.token);
    sendUrl.searchParams.set("q", req.queryId);
    sendUrl.searchParams.set("v", "3");
    if (req.range) {
      sendUrl.searchParams.set("fd", toFlexDate(req.range.from));
      sendUrl.searchParams.set("td", toFlexDate(req.range.to));
    }
    const sent = await this.withRetries(async () => {
      const r = parseStatusResponse(await get(sendUrl));
      if (r.status === "Success" && r.referenceCode) return r;
      throw FlexError.fromCode(r.errorCode ?? "unbekannt", r.errorMessage);
    });
    const referenceCode = sent.referenceCode as string;

    // Schritt 2: Bericht abholen, solange IBKR ihn noch erstellt (1019) warten.
    const getUrl = new URL(sent.url || `${this.baseUrl}/GetStatement`);
    getUrl.searchParams.set("t", req.token);
    getUrl.searchParams.set("q", referenceCode);
    getUrl.searchParams.set("v", "3");
    await this.sleep(this.backoffMs[0] ?? 0);
    const xml = await this.withRetries(async () => {
      const body = await get(getUrl);
      if (isStatement(body)) return body;
      const r = parseStatusResponse(body);
      throw FlexError.fromCode(r.errorCode ?? STATEMENT_IN_PROGRESS, r.errorMessage);
    });
    return { xml, referenceCode, requests };
  }

  private async withRetries<T>(step: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await step();
      } catch (err) {
        const transient =
          err instanceof FlexError ? err.transient || isTransientCode(err.code ?? "") : false;
        const wait = this.backoffMs[attempt];
        if (!transient || wait === undefined) throw err;
        await this.sleep(wait);
      }
    }
  }
}
