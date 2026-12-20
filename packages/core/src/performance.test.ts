import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import { FxTable } from "./fx.ts";
import type { CashTransferInput, NavInput } from "./model.ts";
import { money } from "./money.ts";
import {
  externalFlows,
  headerKpis,
  navSeries,
  performanceByPeriod,
  type SeriesContext,
  twr,
} from "./performance.ts";

const d = (v: string) => new Decimal(v);
const nav = (accountId: string, date: string, total: string): NavInput => ({
  accountId,
  date,
  total: d(total),
  cash: null,
});

const fx = new FxTable([
  { date: "2025-01-01", from: "USD", to: "EUR", rate: d("0.9") },
  { date: "2025-01-03", from: "USD", to: "EUR", rate: d("0.8") },
]);

describe("Wechselkurse", () => {
  it("nimmt den letzten Kurs vor dem Tag und leitet Umkehrkurse ab", () => {
    expect(fx.rate("USD", "EUR", "2025-01-02").toString()).toBe("0.9");
    expect(fx.rate("EUR", "USD", "2025-01-03").toString()).toBe("1.25");
    expect(fx.convert(money("100", "USD"), "EUR", "2025-01-05").amount.toString()).toBe("80");
  });

  it("rechnet Kreuzkurse über die Basiswährung", () => {
    const t = new FxTable([
      { date: "2025-01-01", from: "USD", to: "EUR", rate: d("0.9") },
      { date: "2025-01-01", from: "CHF", to: "EUR", rate: d("1.05") },
    ]);
    expect(t.rate("CHF", "USD", "2025-01-01").toFixed(6)).toBe("1.166667");
  });
});

describe("Rendite (TWR)", () => {
  const ctx: SeriesContext = {
    accountIds: ["A"],
    baseCurrency: new Map([["A", "EUR"]]),
    currency: "EUR",
    fx,
  };

  it("lässt Einzahlungen die Rendite nicht verzerren", () => {
    const navs = [
      nav("A", "2025-01-01", "1000"),
      nav("A", "2025-01-02", "1100"),
      nav("A", "2025-01-03", "2200"),
    ];
    const flows = externalFlows({
      cashTransactions: [
        {
          key: "dep",
          accountId: "A",
          type: "Deposits/Withdrawals",
          description: null,
          date: "2025-01-03",
          dateTime: "2025-01-03T00:00:00",
          currency: "EUR",
          amount: d("1000"),
          fxRateToBase: d("1"),
          conid: null,
          symbol: null,
        },
      ],
      cashTransfers: [],
      positionTransfers: [],
    });
    const s = navSeries(navs, flows, ctx);
    // Tag 2: 1100/1000 − 1 = 10 %; Tag 3: (2200 − 1000)/1100 − 1 = 9,0909 %
    expect(s[1]?.return?.toString()).toBe("0.1");
    expect(s[2]?.return?.toFixed(6)).toBe("0.090909");
    expect(twr(s).toFixed(6)).toBe("0.200000");

    const [row] = performanceByPeriod(s, "month");
    expect(row?.change.toString()).toBe("2200");
    expect(row?.flows.toString()).toBe("1000");
    expect(row?.twr.toFixed(6)).toBe("0.200000");
    expect(headerKpis(s)?.nav.toString()).toBe("2200");
  });

  it("rechnet in USD mit dem Kurs des jeweiligen Tages", () => {
    const navs = [nav("A", "2025-01-01", "900"), nav("A", "2025-01-03", "800")];
    const s = navSeries(navs, [], { ...ctx, currency: "USD" });
    // 900 € / 0,9 = 1000 $, 800 € / 0,8 = 1000 $ → in USD keine Veränderung
    expect(s.map((p) => p.nav.toString())).toEqual(["1000", "1000"]);
    expect(twr(s).toString()).toBe("0");
  });

  it("rechnet interne Überträge in der Gruppe heraus, im Einzeldepot nicht", () => {
    const navs = [
      nav("A", "2025-01-01", "1000"),
      nav("B", "2025-01-01", "1000"),
      nav("A", "2025-01-02", "500"),
      nav("B", "2025-01-02", "1500"),
    ];
    const transfer = (accountId: string, amount: string, counter: string): CashTransferInput => ({
      key: `${accountId}-t`,
      accountId,
      date: "2025-01-02",
      currency: "EUR",
      amount: d(amount),
      fxRateToBase: d("1"),
      counterpartyAccountId: counter,
      internal: true,
    });
    const flows = externalFlows({
      cashTransactions: [],
      cashTransfers: [transfer("A", "-500", "B"), transfer("B", "500", "A")],
      positionTransfers: [],
    });
    const base = new Map([
      ["A", "EUR"],
      ["B", "EUR"],
    ]);
    const group = navSeries(navs, flows, { ...ctx, accountIds: ["A", "B"], baseCurrency: base });
    expect(group[1]?.flow.toString()).toBe("0");
    expect(twr(group).toString()).toBe("0");

    const onlyA = navSeries(navs, flows, { ...ctx, accountIds: ["A"], baseCurrency: base });
    expect(onlyA[1]?.flow.toString()).toBe("-500");
    expect(twr(onlyA).toString()).toBe("0");
  });

  it("zählt ein Depot, das später in die Gruppe kommt, als Zufluss statt als Gewinn", () => {
    const navs = [
      nav("A", "2025-01-01", "1000"),
      nav("A", "2025-01-02", "1100"),
      nav("B", "2025-01-02", "5000"),
      nav("A", "2025-01-03", "1100"),
      nav("B", "2025-01-03", "5100"),
    ];
    const base = new Map([
      ["A", "EUR"],
      ["B", "EUR"],
    ]);
    const s = navSeries(navs, [], { ...ctx, accountIds: ["A", "B"], baseCurrency: base });
    expect(s.map((p) => p.flow.toString())).toEqual(["0", "5000", "0"]);
    // Tag 2: (6100 − 5000)/1000 − 1 = 10 %; Tag 3: 6200/6100 − 1
    expect(s[1]?.return?.toString()).toBe("0.1");
    expect(s[2]?.return?.toFixed(6)).toBe("0.016393");
    const [row] = performanceByPeriod(s, "month");
    expect(row?.flows.toString()).toBe("5000");
    expect(row?.twr.toFixed(6)).toBe("0.118033");
  });
});
