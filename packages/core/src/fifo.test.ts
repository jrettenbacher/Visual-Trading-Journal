import { describe, expect, it } from "vitest";
import { buildCampaigns } from "./campaigns.ts";
import { runFifo } from "./fifo.ts";
import { optionStats } from "./option-stats.ts";
import { groupOrders } from "./orders.ts";
import { exec, option, stock } from "./test-helpers.ts";

const ACME = stock("ACME", "1");
const PUT = option(ACME, "2", "P", "50", "2025-02-21");
const CALL = option(ACME, "3", "C", "55", "2025-03-21");

describe("FIFO", () => {
  it("schließt Long-Lots in FIFO-Reihenfolge mit anteiligen Gebühren", () => {
    const r = runFifo([
      exec(ACME, "2025-01-02T10:00:00", "100", "10", { commission: "-1", key: "b1" }),
      exec(ACME, "2025-01-03T10:00:00", "100", "12", { commission: "-1", key: "b2" }),
      exec(ACME, "2025-01-04T10:00:00", "-150", "13", { commission: "-1.5", key: "s1" }),
    ]);
    // 100 × (13 − 10) − 1 − 1 + 50 × (13 − 12) − 0,5 − 0,5 = 347
    expect(r.effects.get("s1")?.realized.toString()).toBe("347");
    expect(r.closings).toHaveLength(2);
    expect(r.openLots).toHaveLength(1);
    expect(r.openLots[0]?.quantity.toString()).toBe("50");
    expect(r.openLots[0]?.cost.toString()).toBe("600.5");
  });

  it("dreht über null: Rest eröffnet eine Gegenposition", () => {
    const r = runFifo([
      exec(ACME, "2025-01-02T10:00:00", "100", "10", { key: "b1" }),
      exec(ACME, "2025-01-03T10:00:00", "-150", "11", { key: "s1" }),
    ]);
    expect(r.effects.get("s1")?.realized.toString()).toBe("100");
    expect(r.effects.get("s1")?.opened.toString()).toBe("50");
    expect(r.openLots[0]?.side).toBe("short");
    expect(r.openLots[0]?.cost.toString()).toBe("-550");
  });

  it("realisiert bei Verfall eines Short Puts die volle Prämie", () => {
    const r = runFifo([
      exec(PUT, "2025-01-02T10:00:00", "-2", "1.5", { commission: "-2.1", key: "sto" }),
      exec(PUT, "2025-02-21T16:20:00", "2", "0", { notes: ["Ep"], orderId: null, key: "ep" }),
    ]);
    expect(r.effects.get("ep")?.realized.toString()).toBe("297.9");
    expect(r.closings.every((c) => c.outcome === "expired" && c.side === "short")).toBe(true);
    expect(r.openLots).toHaveLength(0);
  });

  it("rechnet in Basiswährung mit dem Kurs der Eröffnung und der Schließung", () => {
    const r = runFifo([
      exec(ACME, "2025-01-02T10:00:00", "10", "100", { fx: "0.9", key: "b" }),
      exec(ACME, "2025-02-02T10:00:00", "-10", "100", { fx: "0.95", key: "s" }),
    ]);
    // Kein Kursgewinn in USD, aber Währungsgewinn in EUR: 1000 × (0,95 − 0,9) = 50
    expect(r.effects.get("s")?.realized.toString()).toBe("0");
    expect(r.effects.get("s")?.realizedBase.toString()).toBe("50");
  });

  it("überspringt Devisen-Trades", () => {
    const fx = { ...stock("EUR.USD", "9"), assetCategory: "CASH" };
    const r = runFifo([exec(fx, "2025-01-02T10:00:00", "-1000", "1.05")]);
    expect(r.openLots).toHaveLength(0);
  });
});

describe("Trade-Liste", () => {
  it("fasst Teilausführungen je Order zusammen", () => {
    const execs = [
      exec(PUT, "2025-01-02T10:00:00", "-1", "1.5", { commission: "-1.05", orderId: "o1" }),
      exec(PUT, "2025-01-02T10:00:03", "-2", "1.6", { commission: "-1.10", orderId: "o1" }),
    ];
    const fifo = runFifo(execs);
    const [row] = groupOrders(execs, fifo.effects);
    expect(row?.partial).toBe(true);
    expect(row?.quantity.toString()).toBe("-3");
    // (1,5 × 1 + 1,6 × 2) / 3
    expect(row?.avgPrice.toFixed(6)).toBe("1.566667");
    expect(row?.commission.toString()).toBe("-2.15");
    expect(row?.netCash.toString()).toBe("467.85");
    expect(row?.direction).toBe("open");
    expect(row?.action).toBe("sell");
    // Cashflow pro Aktie = 467,85 / 300 = 1,5595; Rendite Teilkapital = 1,5595 / 50
    expect(row?.cashflowPerShare?.toString()).toBe("1.5595");
    expect(row?.yieldOnStrike?.toString()).toBe("0.03119");
  });

  describe("Prämie zugeteilter Optionen", () => {
    const wheel = [
      exec(PUT, "2025-01-02T10:00:00", "-1", "1.5", { key: "sto" }),
      exec(PUT, "2025-02-21T16:20:00", "1", "0", { notes: ["A"], orderId: null, key: "a-put" }),
      // Aktienseite vor der Optionsseite geliefert: Reihenfolge darf nicht stören.
      exec(ACME, "2025-02-21T16:20:00", "100", "50", {
        notes: ["A"],
        orderId: null,
        key: "a-buy",
      }),
      exec(CALL, "2025-02-24T10:00:00", "-1", "1", { key: "stc" }),
      exec(ACME, "2025-03-21T16:20:00", "-100", "55", {
        notes: ["A"],
        orderId: null,
        key: "a-sell",
      }),
      exec(CALL, "2025-03-21T16:20:00", "1", "0", { notes: ["A"], orderId: null, key: "a-call" }),
    ];
    const r = (key: string, f: ReturnType<typeof runFifo>) =>
      f.effects.get(key)?.realized.toString();

    it("realisiert sie standardmäßig auf der Option (Einstand zum Strike)", () => {
      const f = runFifo(wheel);
      expect(r("a-put", f)).toBe("150");
      expect(r("a-call", f)).toBe("100");
      expect(r("a-sell", f)).toBe("500");
    });

    it("verschiebt sie wie IBKR in Einstand und Erlös der Aktie", () => {
      const f = runFifo(wheel, [], [], undefined, { premiumIntoStock: true });
      expect(r("a-put", f)).toBe("0");
      expect(r("a-call", f)).toBe("0");
      // 5.500 + 100 − (5.000 − 150)
      expect(r("a-sell", f)).toBe("750");
      // Summe bleibt gleich
      const total = (x: ReturnType<typeof runFifo>) =>
        x.closings.reduce((a, c) => a + Number(c.realized), 0);
      expect(total(f)).toBe(total(runFifo(wheel)));
    });

    it("lässt Barausgleich ohne Aktienbuchung auf der Option", () => {
      const cash = [
        exec(PUT, "2025-01-02T10:00:00", "-1", "1.5", { key: "sto" }),
        exec(PUT, "2025-02-21T16:20:00", "1", "0.5", { notes: ["A"], orderId: null, key: "a" }),
      ];
      const f = runFifo(cash, [], [], undefined, { premiumIntoStock: true });
      expect(r("a", f)).toBe("100");
    });
  });

  it("verknüpft Options- und Aktienseite einer Zuteilung", () => {
    const execs = [
      exec(PUT, "2025-01-02T10:00:00", "-1", "1.5"),
      exec(PUT, "2025-02-21T16:20:00", "1", "0", { notes: ["A"], orderId: null, key: "a-opt" }),
      exec(ACME, "2025-02-21T16:20:00", "100", "50", { notes: ["A"], orderId: null, key: "a-stk" }),
    ];
    const rows = groupOrders(execs, runFifo(execs).effects);
    const opt = rows.find((r) => r.key === "a-opt");
    expect(opt?.action).toBe("assigned");
    expect(opt?.direction).toBe("close");
    expect(opt?.linkedKey).toBe("a-stk");
    expect(rows.find((r) => r.key === "a-stk")?.linkedKey).toBe("a-opt");
  });
});

describe("Kampagnen und Optionsstatistik", () => {
  const execs = [
    exec(PUT, "2025-01-02T10:00:00", "-2", "1.5", { key: "sto" }),
    exec(PUT, "2025-02-21T16:20:00", "1", "0", { notes: ["A"], orderId: null, key: "a1" }),
    exec(PUT, "2025-02-21T16:20:00", "1", "0", { notes: ["Ep"], orderId: null, key: "e1" }),
    exec(ACME, "2025-02-21T16:20:00", "100", "50", { notes: ["A"], orderId: null, key: "stk" }),
    exec(CALL, "2025-02-24T10:00:00", "-1", "1", { key: "cc" }),
  ];

  it("hält die Kampagne offen und rechnet den effektiven Einstand", () => {
    const fifo = runFifo(execs);
    const [c] = buildCampaigns({ executions: execs, fifo });
    expect(c?.status).toBe("open");
    expect(c?.cashflow.options.toString()).toBe("400");
    expect(c?.cashflow.stocks.toString()).toBe("-5000");
    // (5000 − 400) / 100
    expect(c?.stock.effectiveCost?.toString()).toBe("46");
    expect(c?.stock.avgCost?.toString()).toBe("50");
    expect(c?.legs.map((l) => l.quantity.toString()).sort()).toEqual(["-1", "100"]);
    // Covered Call bindet nichts.
    expect(c?.bound.toString()).toBe("0");
    expect(c?.nextExpiry).toBe("2025-03-21");
  });

  it("schließt die Kampagne bei null und beginnt danach eine neue", () => {
    const more = [
      ...execs,
      exec(CALL, "2025-03-21T16:20:00", "1", "0", { notes: ["A"], orderId: null }),
      exec(ACME, "2025-03-21T16:20:00", "-100", "55", { notes: ["A"], orderId: null }),
      exec(ACME, "2025-04-01T10:00:00", "10", "60"),
    ];
    const campaigns = buildCampaigns({ executions: more, fifo: runFifo(more) });
    expect(campaigns.map((c) => c.status)).toEqual(["closed", "open"]);
    expect(campaigns[0]?.holdingDays).toBe(78);
    expect(campaigns[0]?.cashflow.total.toString()).toBe("900");
  });

  it("zählt Ausgänge je Optionsart nach Kontrakten", () => {
    const stats = optionStats(runFifo(execs).closings);
    expect(stats).toHaveLength(1);
    expect(stats[0]?.kind).toBe("-P");
    expect(stats[0]?.expired.share.toString()).toBe("0.5");
    expect(stats[0]?.assigned.share.toString()).toBe("0.5");
    expect(stats[0]?.closed.share.toString()).toBe("0");
  });
});
