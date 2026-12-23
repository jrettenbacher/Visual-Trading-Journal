import { type Campaign, Decimal, FxTable } from "@vtj/core";
import { describe, expect, it } from "vitest";
import { parseDecimal, parseGridInput } from "./grid-input";
import {
  assignmentKey,
  campaignsOfStrategy,
  matchesStrategy,
  monthlyResults,
  profitFactor,
  type StrategyBook,
  strategyIdOf,
  summarizeStrategy,
  winRate,
} from "./strategies";
import { parseSince, parseStrategyInput } from "./strategy-input";

const d = (v: string | number) => new Decimal(v);

function campaign(
  accountId: string,
  underlyingKey: string,
  firstDate: string,
  extra: Partial<Campaign> = {},
): Campaign {
  return {
    id: `${accountId}|${underlyingKey}|${firstDate}`,
    accountId,
    underlyingKey,
    symbol: underlyingKey,
    currency: "USD",
    status: "closed",
    firstDate,
    lastDate: firstDate,
    executionKeys: [],
    cashflow: { total: d(100), options: d(80), stocks: d(20) },
    profit: null,
    bound: d(0),
    stock: { quantity: d(0), cost: d(0), avgCost: null, effectiveCost: null },
    optionStats: [],
    ...extra,
  } as unknown as Campaign;
}

const book = (since: string | null = null): StrategyBook => ({
  strategies: [{ id: "s1", name: "Grid", summary: null, docUrl: null }],
  assignments: new Map([
    [
      assignmentKey("U1", "iwm"),
      { strategyId: "s1", ibkrAccountId: "U1", underlyingKey: "iwm", symbol: "IWM", since },
    ],
  ]),
  grids: new Map(),
});

describe("Zuordnung von Strategien", () => {
  it("gilt je Depot und Basiswert", () => {
    const b = book();
    expect(strategyIdOf(b, campaign("U1", "iwm", "2025-01-02"))).toBe("s1");
    expect(strategyIdOf(b, campaign("U2", "iwm", "2025-01-02"))).toBeNull();
    expect(strategyIdOf(b, campaign("U1", "tqqq", "2025-01-02"))).toBeNull();
  });

  it("lässt Kampagnen vor dem Beginn weg", () => {
    const b = book("2025-03-01");
    expect(strategyIdOf(b, campaign("U1", "iwm", "2025-02-28"))).toBeNull();
    expect(strategyIdOf(b, campaign("U1", "iwm", "2025-03-01"))).toBe("s1");
  });

  it("filtert nach Strategie und nicht zugeordnet", () => {
    const b = book();
    const iwm = campaign("U1", "iwm", "2025-01-02");
    const other = campaign("U1", "tqqq", "2025-01-02");
    expect([iwm, other].filter((c) => matchesStrategy("", b, c))).toHaveLength(2);
    expect([iwm, other].filter((c) => matchesStrategy("s1", b, c))).toEqual([iwm]);
    expect([iwm, other].filter((c) => matchesStrategy("-", b, c))).toEqual([other]);
  });

  it("nimmt nur Depots der Ansicht", () => {
    const campaigns = [campaign("U1", "iwm", "2025-01-02")];
    const p = (ids: string[]) =>
      ({ analysis: { campaigns }, ibkrIds: new Set(ids) }) as unknown as Parameters<
        typeof campaignsOfStrategy
      >[0];
    expect(campaignsOfStrategy(p(["U1"]), book(), "s1")).toHaveLength(1);
    expect(campaignsOfStrategy(p(["U2"]), book(), "s1")).toHaveLength(0);
  });
});

describe("Auswertung einer Strategie", () => {
  const exec = (key: string, tradeDate: string, netCash: number, putCall: "P" | null = "P") => ({
    key,
    accountId: "U1",
    tradeDate,
    netCash: d(netCash),
    instrument: { assetCategory: putCall ? "OPT" : "STK", putCall, currency: "USD" },
  });
  const p = (currency = "USD") =>
    ({
      asOf: "2025-06-30",
      currency,
      fx: new FxTable([]),
      input: {
        executions: [
          exec("alt", "2024-12-30", 500),
          exec("put", "2025-01-02", 342),
          exec("hedge", "2025-01-02", -338),
          exec("call", "2025-02-02", 996),
          exec("aktie", "2025-01-09", -10000, null),
          exec("fremd", "2025-01-02", 999),
        ],
      },
    }) as unknown as Parameters<typeof summarizeStrategy>[0];

  it("summiert offene und geschlossene Kampagnen und rechnet die Cashflowrendite", () => {
    const s = summarizeStrategy(
      p(),
      [
        campaign("U1", "iwm", "2024-12-30"),
        campaign("U1", "iwm", "2025-01-02", {
          status: "open",
          executionKeys: ["alt", "put", "hedge", "call", "aktie"],
          cashflow: { total: d(-8500), options: d(1500), stocks: d(-10000) },
          profit: d(1200),
          bound: d(3000),
          stock: { quantity: d(100), cost: d(10000), avgCost: d(100), effectiveCost: d(85) },
        }),
      ],
      "2025-07-01",
    );
    expect([s.open, s.closed]).toEqual([1, 1]);
    expect(s.cashflow.total.toString()).toBe("-8400");
    expect(s.profit.toString()).toBe("1300");
    expect(s.bound.toString()).toBe("3000");
    // Prämien 2025 nach Absicherung: 342 − 338 + 996 = 1.000 auf 10.000 Einstand
    expect(s.yearPremium.toString()).toBe("1000");
    expect(s.cashflowYield?.toString()).toBe("0.1");
    expect(s.incomplete).toBe(false);
  });

  it("meldet fehlende Kurse und lässt die Rendite ohne Aktien leer", () => {
    const open = campaign("U1", "iwm", "2025-01-02", { status: "open", profit: null });
    const s = summarizeStrategy(p(), [open], "2025-07-01");
    expect(s.incomplete).toBe(true);
    expect(s.cashflowYield).toBeNull();
    expect(
      summarizeStrategy(p("EUR"), [campaign("U1", "iwm", "2025-01-02")], "2025-07-01").incomplete,
    ).toBe(true);
  });
});

describe("Eingaben", () => {
  const form = (v: Record<string, string>) => ({ get: (k: string) => v[k] ?? null });

  it("prüft Name, Link und Länge, ohne zu kürzen", () => {
    expect(parseStrategyInput(form({})).errors).toHaveProperty("name");
    expect(
      parseStrategyInput(form({ name: "A", docUrl: "javascript:alert(1)" })).errors,
    ).toHaveProperty("docUrl");
    expect(
      parseStrategyInput(form({ name: "A", documentation: "x".repeat(100_001) })).errors,
    ).toHaveProperty("documentation");
    const ok = parseStrategyInput(
      form({ name: "  Mein   Grid ", documentation: "# A\r\n\r\nB\n", docUrl: "https://a.de/x" }),
    );
    expect(ok.errors).toEqual({});
    expect(ok.input).toEqual({
      name: "Mein Grid",
      summary: null,
      documentation: "# A\n\nB",
      docUrl: "https://a.de/x",
    });
  });

  it("nimmt nur echte Kalendertage als Beginn", () => {
    expect(parseSince("2025-02-28")).toBe("2025-02-28");
    for (const v of ["2025-02-30", "2025-13-01", "", null, "gestern"]) {
      expect(parseSince(v)).toBeNull();
    }
  });

  it("liest deutsche und englische Dezimalzahlen", () => {
    const read = (v: string) => parseDecimal(v)?.toString() ?? null;
    expect(["239", "239,5", "239.5", "1.239,50"].map(read)).toEqual([
      "239",
      "239.5",
      "239.5",
      "1239.5",
    ]);
    for (const v of ["", "abc", "-5", "1,2,3", "12.34,5", "1e5"]) expect(read(v)).toBeNull();
  });

  it("prüft den Grid-Plan und rechnet Prozent in einen Anteil um", () => {
    const ok = {
      startedOn: "2025-01-02",
      initial: "239,50",
      step: "5",
      levels: "9",
      contracts: "1",
      note: " Neustart ",
    };
    expect(parseGridInput(form(ok))).toEqual({
      startedOn: "2025-01-02",
      initial: "239.5",
      step: "0.05",
      levels: 9,
      contractsPerLevel: 1,
      note: "Neustart",
    });
    for (const bad of [
      { startedOn: "" },
      { initial: "0" },
      { step: "100" },
      { levels: "51" },
      { contracts: "1.5" },
      { note: "x".repeat(501) },
    ]) {
      expect(typeof parseGridInput(form({ ...ok, ...bad }))).toBe("string");
    }
  });
});

describe("Monatsübersicht", () => {
  it("trennt Short-, Long-Optionen und Aktien und zählt eine Schließung einmal", () => {
    const opt = { assetCategory: "OPT", putCall: "P", currency: "USD" };
    const close = (
      closeKey: string,
      closeDate: string,
      realized: number,
      side: string,
      i = opt,
    ) => ({
      accountId: "U1",
      closeKey,
      closeDate,
      realized: d(realized),
      side,
      instrument: i,
    });
    const r = monthlyResults(
      {
        currency: "USD",
        fx: new FxTable([]),
        input: {
          executions: [
            {
              key: "a",
              accountId: "U1",
              tradeDate: "2025-01-02",
              netCash: d(300),
              instrument: opt,
            },
            {
              key: "x",
              accountId: "U1",
              tradeDate: "2025-01-02",
              netCash: d(999),
              instrument: opt,
            },
          ],
        },
        analysis: {
          fifo: {
            closings: [
              close("b", "2025-01-10", 100, "short"),
              close("b", "2025-01-10", 200, "short"),
              close("c", "2025-02-10", -100, "long"),
              close("s", "2025-02-11", 50, "long", { ...opt, assetCategory: "STK" }),
              close("x", "2025-02-11", 999, "short"),
            ],
          },
        },
      } as unknown as Parameters<typeof monthlyResults>[0],
      [campaign("U1", "iwm", "2025-01-02", { executionKeys: ["a", "b", "c", "s"] })],
    );
    expect(r.months.map((m) => m.month)).toEqual(["2025-02", "2025-01"]);
    const { total } = r;
    expect(
      [total.premium, total.shortOptions, total.longOptions, total.stocks].map(String),
    ).toEqual(["300", "300", "-100", "50"]);
    expect([total.trades, total.wins]).toEqual([2, 1]);
    expect(winRate(total)?.toString()).toBe("0.5");
    expect(profitFactor(total)?.toString()).toBe("3");
    expect(profitFactor(r.months[1] as (typeof r.months)[number])).toBeNull();
  });
});
