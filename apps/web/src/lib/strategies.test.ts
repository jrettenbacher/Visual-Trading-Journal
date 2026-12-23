import { type Campaign, Decimal, FxTable } from "@vtj/core";
import { describe, expect, it } from "vitest";
import {
  assignmentKey,
  campaignsOfStrategy,
  matchesStrategy,
  type StrategyBook,
  strategyIdOf,
  summarizeStrategy,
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
});
