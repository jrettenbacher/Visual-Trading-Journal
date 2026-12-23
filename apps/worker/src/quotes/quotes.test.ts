import { schema } from "@vtj/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inRollback, setupDb, teardownDb, url } from "../flex/test-helpers.ts";
import { isQuoteRefreshDue, refreshQuotes } from "./refresh.ts";
import { parseQuote } from "./twelve-data.ts";

const body = (symbol: string, close: string) => ({
  symbol,
  currency: "USD",
  close,
  timestamp: 1797863400,
  last_quote_at: 1797886740,
});

const answer = (json: (symbol: string) => unknown, status = 200) =>
  vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const symbol = new URL(String(input)).searchParams.get("symbol") ?? "";
    return new Response(JSON.stringify(json(symbol)), { status });
  });

describe("Twelve Data", () => {
  it("liest Kurs und Zeitpunkt", () => {
    const q = parseQuote("IWM", body("IWM", "267.59"));
    expect(q.price.toString()).toBe("267.59");
    expect(q.quotedAt.toISOString()).toBe(new Date(1797886740_000).toISOString());
  });

  it("lehnt Fehler, fremde Symbole und unbrauchbare Kurse ab", () => {
    expect(() => parseQuote("IWM", { status: "error", code: 401, message: "x" })).toThrow("401");
    expect(() => parseQuote("IWM", body("SPY", "731"))).toThrow();
    expect(() => parseQuote("IWM", body("IWM", "NaN"))).toThrow();
    expect(() => parseQuote("IWM", body("IWM", "0.00"))).toThrow();
    expect(() => parseQuote("IWM", null)).toThrow();
  });
});

describe("Fälligkeit der Fondskurse", () => {
  const before = new Date("2026-12-21T12:00:00Z");
  it.each([
    ["ohne Kurs immer", null, "2026-12-20T03:00:00Z", true],
    ["in der Handelszeit", before, "2026-12-21T15:00:00Z", true],
    ["kurz nach Handelsschluss", before, "2026-12-21T21:30:00Z", true],
    ["vor Handelsbeginn", before, "2026-12-21T14:00:00Z", false],
    ["abends", before, "2026-12-21T23:00:00Z", false],
    ["am Wochenende", before, "2026-12-26T16:00:00Z", false],
    ["vor Ablauf von 30 Minuten", new Date("2026-12-21T15:00:00Z"), "2026-12-21T15:20:00Z", false],
    ["Sommerzeit", before, "2027-07-01T13:40:00Z", true],
  ])("%s", (_name, last, now, due) => {
    expect(isQuoteRefreshDue(last, new Date(now))).toBe(due);
  });
});

describe.skipIf(!url)("refreshQuotes", () => {
  beforeAll(setupDb);
  afterAll(teardownDb);

  it("speichert beide Fonds und ruft erst nach 30 Minuten wieder ab", async () => {
    await inRollback(async (db) => {
      await db.delete(schema.marketQuote);
      const fetchFn = answer((s) => body(s, s === "IWM" ? "267.59" : "731.48"));
      const now = new Date("2026-12-21T16:00:00Z");
      expect(await refreshQuotes(db, "geheim", now, fetchFn)).toBe(2);
      expect(await refreshQuotes(db, "geheim", now, fetchFn)).toBe(0);
      const later = new Date("2026-12-21T16:30:00Z");
      expect(await refreshQuotes(db, "geheim", later, fetchFn)).toBe(2);
      const rows = await db.select().from(schema.marketQuote);
      expect(rows.map((r) => [r.symbol, r.price]).sort()).toEqual([
        ["IWM", "267.59"],
        ["SPY", "731.48"],
      ]);
      expect(String(fetchFn.mock.calls[0]?.[0])).not.toContain("geheim");
      expect(fetchFn.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: "apikey geheim" });
    });
  });

  it("behält bei Fehlern den alten Kurs und wirft nicht; ohne Schlüssel kein Abruf", async () => {
    await inRollback(async (db) => {
      await db.delete(schema.marketQuote);
      const now = new Date("2026-12-21T16:00:00Z");
      await refreshQuotes(
        db,
        "geheim",
        now,
        answer((s) => body(s, "267.59")),
      );
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const later = new Date("2026-12-21T17:00:00Z");
      expect(
        await refreshQuotes(
          db,
          "geheim",
          later,
          answer(() => ({}), 429),
        ),
      ).toBe(0);
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0]?.[0])).not.toContain("geheim");
      warn.mockRestore();
      const rows = await db.select().from(schema.marketQuote);
      expect(rows.map((r) => r.price)).toEqual(["267.59", "267.59"]);
      const unused = answer(() => ({}));
      expect(await refreshQuotes(db, undefined, later, unused)).toBe(0);
      expect(unused).not.toHaveBeenCalled();
    });
  });
});
