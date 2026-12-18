import { describe, expect, it } from "vitest";
import { FlexClient } from "./client.ts";
import { FlexError } from "./errors.ts";
import type { RateLimiter } from "./rate-limit.ts";

const ok = (ref: string) =>
  `<FlexStatementResponse timestamp="15 December, 2026 09:30 AM EST"><Status>Success</Status><ReferenceCode>${ref}</ReferenceCode><Url>https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url></FlexStatementResponse>`;
const fail = (code: string, msg = "x") =>
  `<FlexStatementResponse timestamp="x"><Status>Warn</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>${msg}</ErrorMessage></FlexStatementResponse>`;
const statement = `<?xml version="1.0"?>\n<FlexQueryResponse queryName="q" type="AF"><FlexStatements count="0"></FlexStatements></FlexQueryResponse>`;

function setup(responses: (string | Error | { status: number })[]) {
  const urls: URL[] = [];
  const headers: Record<string, string>[] = [];
  const sleeps: number[] = [];
  const acquired: string[] = [];
  const limiter: RateLimiter = {
    async acquire(key) {
      acquired.push(key);
    },
  };
  const fetchFn = (async (input: URL, init?: RequestInit) => {
    urls.push(new URL(input));
    headers.push(init?.headers as Record<string, string>);
    const r = responses.shift();
    if (r === undefined) throw new Error("keine Antwort mehr");
    if (r instanceof Error) throw r;
    if (typeof r === "object") return new Response("Fehler", { status: r.status });
    return new Response(r, { status: 200 });
  }) as unknown as typeof fetch;
  const client = new FlexClient({
    limiter,
    fetch: fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, urls, headers, sleeps, acquired };
}

describe("Flex-Client", () => {
  it("fordert an, wartet bei 1019 und holt die XML-Datei", async () => {
    const t = setup([ok("REF1"), fail("1019", "Statement generation in progress"), statement]);
    const res = await t.client.fetchStatement({
      token: "TOKEN",
      queryId: "123",
      limiterKey: "conn-1",
      range: { from: "2025-01-01", to: "2025-12-31" },
    });
    expect(res.xml).toBe(statement);
    expect(res.referenceCode).toBe("REF1");
    expect(res.requests).toBe(3);
    const [send, get] = t.urls;
    expect(send?.pathname).toMatch(/SendRequest$/);
    expect(Object.fromEntries(send?.searchParams ?? [])).toEqual({
      t: "TOKEN",
      q: "123",
      v: "3",
      fd: "20250101",
      td: "20251231",
    });
    expect(get?.pathname).toMatch(/GetStatement$/);
    expect(get?.searchParams.get("q")).toBe("REF1");
    expect(t.headers[0]?.["User-Agent"]).toMatch(/VisualTradingJournal/);
    expect(t.acquired).toEqual(["conn-1", "conn-1", "conn-1"]);
    expect(t.sleeps).toEqual([5_000, 5_000]);
  });

  it("wiederholt vorübergehende Fehler mit wachsender Pause", async () => {
    const t = setup([new Error("ECONNRESET"), { status: 503 }, fail("1018"), ok("R"), statement]);
    await t.client.fetchStatement({ token: "T", queryId: "1", limiterKey: "k" });
    expect(t.sleeps).toEqual([5_000, 10_000, 20_000, 5_000]);
  });

  it("bricht nach 5 Versuchen ab und meldet den Fehler als vorübergehend", async () => {
    const t = setup([ok("R"), ...Array.from({ length: 5 }, () => fail("1019"))]);
    const err = await t.client
      .fetchStatement({ token: "T", queryId: "1", limiterKey: "k" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(FlexError);
    expect(err.code).toBe("1019");
    expect(err.transient).toBe(true);
    expect(t.urls).toHaveLength(6);
  });

  it("versucht es bei abgelaufenem Token nicht erneut", async () => {
    const t = setup([fail("1012", "Token has expired.")]);
    const err = await t.client
      .fetchStatement({ token: "T", queryId: "1", limiterKey: "k" })
      .catch((e) => e);
    expect(err.code).toBe("1012");
    expect(err.transient).toBe(false);
    expect(err.message).toMatch(/Token abgelaufen/);
    expect(t.urls).toHaveLength(1);
  });
});
