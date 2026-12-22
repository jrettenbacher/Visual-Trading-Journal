import {
  analyze,
  campaignSteps,
  capitalOverview,
  cashBalances,
  currencyPositions,
  Decimal,
  externalFlows,
  FxTable,
  holdingsFromLots,
  money,
  navSeries,
  periodReport,
  type SeriesContext,
  twr,
} from "@vtj/core";
import { describe, expect, it } from "vitest";
import { toCoreInput } from "./core-input.ts";
import { readFixture } from "./fixtures.ts";
import { parseFlexXml } from "./parser.ts";
import { confirmAsTrade, parseTradeConfirmXml } from "./trade-confirm.ts";

/**
 * Fixture-Tests des Rechenkerns: geparste Flex-Dateien → Rechenkern →
 * Abgleich mit den Werten von IBKR (Open Positions, fifoPnlRealized).
 */

const load = (name: string) => toCoreInput(parseFlexXml(readFixture(name)));
const s = (v: Decimal | null | undefined) => v?.toString();

describe("Fixture wheel-campaign (EUR-Konto mit USD-Optionen)", () => {
  const input = load("synthetic/wheel-campaign.xml");
  const a = analyze(input);
  const wheelAccount = input.accounts[0]?.accountId ?? "";

  it("stimmt mit IBKR überein (Positionen und FIFO je Ausführung)", () => {
    expect(a.reconciliation.positions).toEqual([]);
    expect(a.reconciliation.realized).toEqual([]);
    expect(a.reconciliation.ok).toBe(true);
    expect(a.warnings).toEqual([]);
  });

  it("fasst die Teilausführungen des Short Puts zu einer Order zusammen", () => {
    const order = a.orders.find((o) => o.orderId === "7100000001");
    expect(order?.partial).toBe(true);
    expect(order?.executions).toHaveLength(2);
    expect(s(order?.quantity)).toBe("-2");
    expect(s(order?.netCash)).toBe("297.9");
    expect(s(order?.cashflowPerShare)).toBe("1.4895");
    expect(s(order?.yieldOnStrike)).toBe("0.014895");
    const expiry = a.orders.find((o) => o.action === "expired");
    expect(expiry?.direction).toBe("close");
    expect(expiry?.cashflowPerShare).toBeNull();
    expect(s(expiry?.realized)).toBe("297.9");
  });

  it("verknüpft Zuteilung und Ausübung mit dem Aktien-Trade", () => {
    const linked = a.orders.filter((o) => o.linkedKey != null);
    expect(linked).toHaveLength(6);
    expect(linked.map((o) => o.action).sort()).toEqual([
      "assigned",
      "assigned",
      "assigned",
      "assigned",
      "exercised",
      "exercised",
    ]);
  });

  it("teilt XYZ in Kampagnen, sobald Aktien und Optionen auf null stehen", () => {
    const xyz = a.campaigns.filter((c) => c.symbol === "XYZ");
    expect(xyz.map((c) => [c.status, c.firstDate, c.lastDate, c.holdingDays])).toEqual([
      ["closed", "2025-01-06", "2025-01-17", 11],
      ["closed", "2025-01-21", "2025-04-17", 86],
    ]);
    const [first, wheel] = xyz;
    // Erster Short Put verfällt: Kampagne endet, volle Prämie realisiert.
    expect(first?.orderCount).toBe(2);
    expect(s(first?.cashflow.total)).toBe("297.9");
    expect(first?.optionStats.map((o) => [o.kind, s(o.expired.share)])).toEqual([["-P", "1"]]);

    // Wheel: Put zugeteilt, Covered Call zurückgekauft, zweiter Call zugeteilt.
    expect(wheel?.orderCount).toBe(8);
    expect(s(wheel?.cashflow.options)).toBe("465.8");
    expect(s(wheel?.cashflow.stocks)).toBe("500");
    expect(s(wheel?.cashflow.total)).toBe("965.8");
    expect(s(wheel?.realized)).toBe("965.8");
    const stats = Object.fromEntries((wheel?.optionStats ?? []).map((o) => [o.kind, o]));
    expect(s(stats["-P"]?.assigned.share)).toBe("1");
    expect(s(stats["-C"]?.assigned.share)).toBe("0.5");
    expect(s(stats["-C"]?.closed.share)).toBe("0.5");
  });

  it("summiert die Historie des Basiswerts über alle Runden", () => {
    const [first, wheel] = a.campaigns.filter((c) => c.symbol === "XYZ");
    expect(first?.history.campaignCount).toBe(1);
    expect(wheel?.history).toMatchObject({
      campaignCount: 2,
      orderCount: 10,
      firstDate: "2025-01-06",
    });
    // 297,90 + 965,80
    expect(s(wheel?.history.cashflow.total)).toBe("1263.7");
    expect(s(wheel?.history.cashflow.options)).toBe("763.7");
    const stats = Object.fromEntries((wheel?.history.optionStats ?? []).map((o) => [o.kind, o]));
    const put = (c: typeof first, k: "expired" | "assigned") =>
      c?.optionStats.find((o) => o.kind === "-P")?.[k].contracts ?? new Decimal(0);
    // −P: verfallene Kontrakte der ersten Runde, zugeteilte der zweiten
    expect(s(stats["-P"]?.expired.contracts)).toBe(
      s(put(first, "expired").plus(put(wheel, "expired"))),
    );
    expect(s(stats["-P"]?.assigned.contracts)).toBe(
      s(put(first, "assigned").plus(put(wheel, "assigned"))),
    );
    expect(stats["-P"]?.expired.contracts.gt(0)).toBe(true);
    expect(stats["-P"]?.assigned.contracts.gt(0)).toBe(true);
    // Abgeschlossene Runden haben keinen Einstiegspreis
    expect(wheel?.history.effectiveCost).toBeNull();
  });

  it("Trade-Liste verbucht Prämien zugeteilter Optionen wie IBKR bei der Aktie", () => {
    const xyz = a.orders.filter(
      (o) =>
        o.accountId === wheelAccount &&
        (o.instrument.symbol.startsWith("XYZ") || o.instrument.underlyingSymbol === "XYZ"),
    );
    const assignedOptions = xyz.filter(
      (o) => o.instrument.putCall != null && o.action === "assigned",
    );
    expect(assignedOptions.length).toBeGreaterThan(0);
    for (const o of assignedOptions) expect(s(o.realized)).toBe("0");
    // Gesamtsumme gleich wie in der Lot-Rechnung (Einstand zum Strike)
    const orders = xyz.reduce((sum, o) => sum.plus(o.realized), new Decimal(0));
    const lots = a.fifo.closings
      .filter(
        (c) =>
          c.accountId === wheelAccount &&
          (c.instrument.symbol.startsWith("XYZ") || c.instrument.underlyingSymbol === "XYZ"),
      )
      .reduce((sum, c) => sum.plus(c.realized), new Decimal(0));
    expect(s(orders)).toBe(s(lots));
    // Positionen bleiben beim Einstand zum Strike
    expect(a.fifo.closings.some((c) => c.outcome === "assigned" && !c.realized.isZero())).toBe(
      true,
    );
  });

  it("beginnt die Historie beim manuellen Neubeginn", () => {
    const split = analyze({
      ...input,
      campaignStarts: [{ accountId: wheelAccount, executionKey: "5100000009" }],
    });
    const xyz = split.campaigns.filter((c) => c.symbol === "XYZ");
    expect(xyz.map((c) => c.history.campaignCount)).toEqual([1, 2, 1]);
  });

  it("rechnet beim Index-Short-Put den Break-even bei Zuteilung", () => {
    const rut = a.campaigns.find((c) => c.symbol === "RUT");
    const total = rut?.history.cashflow.total ?? new Decimal(0);
    expect(rut?.history.effectiveIfAssigned).toBe(true);
    // Strike 2.000 − Cashflow je Einheit (1 Kontrakt × 100)
    expect(s(rut?.history.effectiveCost)).toBe(s(new Decimal(2000).minus(total.div(100))));
    expect(s(rut?.history.profit)).toBe(s(rut?.profit));
  });

  it("zeigt laufende Summen je Geschäft der Wheel-Kampagne", () => {
    const wheel = a.campaigns.filter((c) => c.symbol === "XYZ")[1];
    if (!wheel) throw new Error("Wheel-Kampagne fehlt");
    const steps = campaignSteps({
      campaign: wheel,
      executions: input.executions,
      transfers: input.positionTransfers,
      fifo: a.fifo,
    });
    // Nach der Zuteilung des Puts: 100 Aktien zum Strike, Prämie 208,95.
    const assigned = steps.get("5100000008");
    expect(s(assigned?.stock)).toBe("100");
    expect(s(assigned?.puts)).toBe("0");
    expect(s(assigned?.stockCost)).toBe("9500");
    expect(s(assigned?.effectiveCost)).toBe("92.9105");
    // Covered Call verkauft: Bestand −1 Call, Prämie senkt den Einstand.
    const call = steps.get("5100000009");
    expect(s(call?.calls)).toBe("-1");
    expect(s(call?.cashflow.options)).toBe("327.9");
    expect(s(call?.effectiveCost)).toBe("91.721");
    // Zum Schluss alles auf null, Σ Cashflow wie die Kampagne. Die Zuteilung
    // des Calls (gleicher Zeitpunkt wie der Aktienverkauf) zeigt denselben Stand.
    const last = steps.get(wheel.executionKeys.at(-1) ?? "");
    expect(s(last?.stock)).toBe("0");
    expect(s(last?.cashflow.total)).toBe(s(wheel.cashflow.total));
    expect(steps.get("5100000014")).toEqual(last);
    expect(last?.effectiveCost).toBeNull();
  });

  it("beginnt auf Wunsch eine neue Kampagne und übernimmt die Aktien zum Einstand", () => {
    const split = analyze({
      ...input,
      campaignStarts: [{ accountId: wheelAccount, executionKey: "5100000009" }],
    });
    const xyz = split.campaigns.filter((c) => c.symbol === "XYZ");
    expect(xyz.map((c) => [c.status, c.firstDate, c.lastDate, c.manualStart])).toEqual([
      ["closed", "2025-01-06", "2025-01-17", false],
      ["closed", "2025-01-21", "2025-02-21", false],
      ["closed", "2025-02-24", "2025-04-17", true],
    ]);
    const [, before, after] = xyz;
    // Vorher: Put-Prämie, Aktienkauf zum Strike, Abgabe der Aktien zum Einstand.
    expect(before?.carriedOut.map((l) => [s(l.quantity), s(l.cost)])).toEqual([["100", "9500"]]);
    expect(s(before?.cashflow.options)).toBe("208.95");
    expect(s(before?.cashflow.stocks)).toBe("0");
    expect(s(before?.cashflow.total)).toBe("208.95");
    // Nachher: Aktien zum Einstand übernommen, Calls und Verkauf.
    expect(after?.carriedIn.map((l) => [s(l.quantity), s(l.cost)])).toEqual([["100", "9500"]]);
    expect(s(after?.cashflow.options)).toBe("256.85");
    expect(s(after?.cashflow.stocks)).toBe("500");
    expect(after?.orderCount).toBe(5);
    // Die Summe beider Teile entspricht der ungeteilten Kampagne.
    expect(s(before?.cashflow.total.plus(after?.cashflow.total ?? 0))).toBe("965.8");
    const steps = campaignSteps({
      campaign: after as NonNullable<typeof after>,
      executions: input.executions,
      fifo: split.fifo,
    });
    // Effektiver Einstand beginnt neu: (9.500 − 118,95) / 100.
    expect(s(steps.get("5100000009")?.effectiveCost)).toBe("93.8105");
    expect(s(steps.get("5100000009")?.stock)).toBe("100");
  });

  it("ignoriert einen Kampagnenanfang beim ersten Geschäft", () => {
    const same = analyze({
      ...input,
      campaignStarts: [{ accountId: wheelAccount, executionKey: "5100000005" }],
    });
    expect(same.campaigns.filter((c) => c.symbol === "XYZ")).toHaveLength(2);
  });

  it("führt ABC nach Ausübung des Long Calls mit effektivem Einstand", () => {
    const abc = a.campaigns.find((c) => c.symbol === "ABC");
    expect(abc?.status).toBe("open");
    expect(s(abc?.stock.quantity)).toBe("100");
    expect(s(abc?.stock.avgCost)).toBe("50");
    // (5000 − (−301,05)) / 100
    expect(s(abc?.stock.effectiveCost)).toBe("53.0105");
    expect(s(abc?.investedLong)).toBe("5000");
    expect(s(abc?.marketValue)).toBe("5200");
    expect(s(abc?.profit)).toBe("-101.05");
    expect(abc?.optionStats.map((o) => [o.kind, s(o.assigned.share)])).toEqual([["+C", "1"]]);
  });

  it("bindet beim Index-Short-Put RUT Strike × Multiplikator", () => {
    const rut = a.campaigns.find((c) => c.symbol === "RUT");
    expect(rut?.status).toBe("open");
    expect(s(rut?.bound)).toBe("200000");
    expect(rut?.nextExpiry).toBe("2025-05-16");
    expect(rut?.legs.map((l) => s(l.quantity))).toEqual(["-1"]);
    expect(s(rut?.profit)).toBe("1298.38");
  });

  it("rechnet die Depotübersicht in EUR mit dem Kurs des letzten Imports", () => {
    const fx = new FxTable(input.fxRates);
    const nav = input.navs.find((n) => n.date === "2025-04-30");
    const o = capitalOverview({
      holdings: holdingsFromLots(a.fifo.openLots),
      cash: [money(nav?.cash ?? new Decimal(0), "EUR")],
      currency: "EUR",
      fx,
      date: "2025-04-30",
    });
    expect(s(o.invested.amount)).toBe("4750");
    expect(s(o.bound.amount)).toBe("190000");
    expect(s(o.free.amount)).toBe("-143320.92");
    expect(s(o.cashAndInvestments.amount)).toBe("51429.08");
    expect(o.leverage?.toFixed(4)).toBe("3.7868");
    expect(o.cashRatio?.toFixed(4)).toBe("-2.7868");
    // In USD: 190.000 € / 0,95 = 200.000 $
    const usd = capitalOverview({
      holdings: holdingsFromLots(a.fifo.openLots),
      cash: [],
      currency: "USD",
      fx,
      date: "2025-04-30",
    });
    expect(s(usd.bound.amount)).toBe("200000");
  });

  it("leitet das Barguthaben je Währung her und trifft das NAV-Cash", () => {
    const cash = cashBalances(input, "U9000004");
    expect(s(cash.get("EUR"))).toBe("9012.5");
    expect(s(cash.get("USD"))).toBe("39649.03");
    const inEur = cash.get("EUR")?.plus(cash.get("USD")?.times("0.95") ?? 0);
    expect(inEur?.toDecimalPlaces(2).toString()).toBe("46679.08");
    expect(currencyPositions(input)).toMatchObject([
      { pair: "EUR.USD", currency: "USD", trades: 1, cashflow: new Decimal("41198") },
    ]);
  });

  it("berechnet TWR und den Monatsbericht in EUR", () => {
    const fx = new FxTable(input.fxRates);
    const ctx: SeriesContext = {
      accountIds: ["U9000004"],
      baseCurrency: new Map([["U9000004", "EUR"]]),
      currency: "EUR",
      fx,
    };
    const series = navSeries(input.navs, externalFlows(input), ctx);
    expect(series.map((p) => s(p.flow))).toEqual(["50000", "0", "0", "0", "-1000"]);
    // Ein- und Auszahlungen herausgerechnet: (50.479,08 + 1.000) / 50.000 − 1
    expect(twr(series).toFixed(7)).toBe("0.0295816");

    const rows = periodReport({ input, fifo: a.fifo, series, ctx, grouping: "month" });
    const april = rows.find((r) => r.period === "2025-04");
    expect(april?.trades).toBe(3);
    expect(s(april?.withdrawals)).toBe("-1000");
    expect(s(april?.interestReceived)).toBe("12.5");
    // Realisiert in Handelswährung zum Kurs des Schließungstags (0,88) …
    // Prämie 178,95 $ × 0,88
    expect(s(april?.realized.options)).toBe("157.476");
    // Aktie: (10.000 $ − 9.500 $) × 0,88
    expect(s(april?.realized.stocks)).toBe("440");
    // … und die implizite Währungsumwandlung bis zum Ergebnis in EUR:
    // Prämie 178,95 $ × (0,921 − 0,88), Aktie 9.500 $ × (0,88 − 0,958)
    expect(s(april?.realized.currency)).toBe("-733.66305");
    // Summe wie in Basiswährung: 178,95 $ × 0,921 + 10.000 $ × 0,88 − 9.500 $ × 0,958
    expect(s(april?.realized.total)).toBe("-136.18705");
    expect(april?.optionStats.map((o) => o.kind)).toEqual(["-C"]);
    const january = rows.find((r) => r.period === "2025-01");
    expect(s(january?.deposits)).toBe("50000");
    expect(s(january?.cashflow.puts)).toBe("488.27445");
    expect(rows[0]?.period).toBe("2025-04");
  });
});

describe("Fixture single-account", () => {
  it("stimmt mit IBKR überein und erkennt die Zuteilung", () => {
    const a = analyze(load("synthetic/single-account.xml"));
    expect(a.reconciliation.ok).toBe(true);
    const acme = a.campaigns.find((c) => c.symbol === "ACME");
    expect(acme?.status).toBe("open");
    expect(s(acme?.stock.quantity)).toBe("200");
    // 200 Aktien decken den Short Call
    expect(s(acme?.bound)).toBe("0");
    // (94.000 − (818,95 + 823,95 + 608,68)) / 200
    expect(s(acme?.stock.effectiveCost)).toBe("458.7421");
  });
});

describe("Fixture master-account (Unterkonten mit internem Übertrag)", () => {
  const input = load("synthetic/master-account.xml");
  const fx = new FxTable(input.fxRates);
  const base = new Map(input.accounts.map((x) => [x.accountId, x.baseCurrency]));
  const flows = externalFlows(input);
  const series = (ids: string[]) =>
    navSeries(input.navs, flows, { accountIds: ids, baseCurrency: base, currency: "EUR", fx });

  it("zählt den Übertrag im Einzeldepot als Abfluss, in der Gruppe nicht", () => {
    expect(s(series(["U9000002"])[0]?.flow)).toBe("-20000");
    expect(s(series(["U9000003"])[0]?.flow)).toBe("20000");
    const group = series(["U9000002", "U9000003"]);
    expect(s(group[0]?.flow)).toBe("0");
    expect(s(group[0]?.nav)).toBe("268839.62");
  });

  it("bindet den RUT-Short-Put mit dem Strike", () => {
    const a = analyze(input);
    expect(a.reconciliation.ok).toBe(true);
    const rut = a.campaigns.find((c) => c.symbol === "RUT");
    expect(s(rut?.bound)).toBe("618000");
  });
});

describe("Fixture missing-expiry (Lücken in den IBKR-Daten)", () => {
  const input = load("synthetic/missing-expiry.xml");
  const a = analyze(input);

  it("schließt Optionen nach ihrem Verfallstag als verfallen und meldet das", () => {
    expect(a.syntheticExpiries.map((e) => e.instrument.conid).sort()).toEqual(["940101", "950101"]);
    expect(a.warnings.filter((w) => w.includes("als verfallen angenommen"))).toHaveLength(2);
    const optionLots = a.fifo.openLots.filter((l) => l.instrument.putCall != null);
    expect(optionLots.map((l) => l.instrument.conid)).toEqual(["940102"]);
    const ep = a.orders.find((o) => o.instrument.conid === "940101" && o.action === "expired");
    expect(s(ep?.realized)).toBe("197.9");
  });

  it("lässt den neuen Short Put offen und zeigt den Verfall richtig", () => {
    const def = a.campaigns.filter((c) => c.symbol === "DEF");
    expect(def.map((c) => c.status)).toEqual(["closed", "open"]);
    expect(def[1]?.nextExpiry).toBe("2025-07-18");
    expect(s(def[1]?.marketValue)).toBe("-100");
  });

  it("meldet die Aktie ohne Zuteilungsbuchung als Abweichung zu IBKR", () => {
    const ghi = a.campaigns.find((c) => c.symbol === "GHI");
    expect(ghi?.status).toBe("open");
    expect(ghi?.legs.map((l) => l.instrument.conid)).toEqual(["950001"]);
    expect(a.reconciliation.positions.map((p) => [p.symbol, s(p.computed), s(p.ibkr)])).toEqual([
      ["GHI", "100", "0"],
    ]);
  });

  it("leitet ohne Conversion Rates die Tageskurse aus fxRateToBase ab", () => {
    const fx = new FxTable(input.fxRates);
    expect(fx.rate("USD", "EUR", "2025-06-30").toString()).toBe("0.9");
    expect(fx.rate("USD", "EUR", "2025-02-03").toString()).toBe("0.95");
  });
});

describe("Fixture stock-split (Aktiensplits)", () => {
  const input = load("synthetic/stock-split.xml");
  const a = analyze(input);

  it("verrechnet Splits statt sie nur zu melden und stimmt mit IBKR überein", () => {
    expect(input.splits).toHaveLength(3);
    expect(a.warnings).toEqual([]);
    expect(a.reconciliation.positions).toEqual([]);
    expect(a.reconciliation.realized).toEqual([]);
  });

  it("skaliert JKL 10:1 auf derselben conid und schließt die Kampagne", () => {
    const jkl = a.campaigns.filter((c) => c.symbol === "JKL");
    expect(jkl.map((c) => c.status)).toEqual(["closed"]);
    expect(s(jkl[0]?.realized)).toBe("1998");
  });

  it("überträgt MNO bei neuer conid mit Einstand und Eröffnungszeitpunkt", () => {
    const lots = a.fifo.openLots.filter((l) => l.instrument.symbol === "MNO");
    expect(lots).toHaveLength(1);
    expect(lots[0]?.instrument.conid).toBe("970002");
    expect(s(lots[0]?.quantity)).toBe("100");
    expect(s(lots[0]?.cost)).toBe("4001");
    expect(lots[0]?.openDateTime).toBe("2024-08-01T10:00:00");
    const mno = a.campaigns.filter((c) => c.symbol === "MNO");
    expect(mno.map((c) => c.status)).toEqual(["open"]);
    expect(s(mno[0]?.stock.quantity)).toBe("100");
    expect(s(mno[0]?.stock.avgCost)).toBe("40.01");
  });
});

describe("Fixture lot-methods (FIFO und LOFO je Depot)", () => {
  const input = load("synthetic/lot-methods.xml");
  const fifo = analyze(input);
  const lofo = analyze({
    ...input,
    accounts: input.accounts.map((a) => ({ ...a, lotMethod: "lofo" as const })),
  });
  const realizedOf = (a: typeof fifo, conid: string) =>
    a.fifo.closings
      .filter((c) => c.instrument.conid === conid)
      .reduce((sum, c) => sum.plus(c.realized), new Decimal(0));
  const openOf = (a: typeof fifo, conid: string) =>
    a.fifo.openLots.filter((l) => l.instrument.conid === conid);

  it("FIFO schließt die ältesten Lots und stimmt mit IBKR überein", () => {
    expect(fifo.reconciliation.ok).toBe(true);
    // 5.999 − 5.001 (Lot zu 50 $)
    expect(s(realizedOf(fifo, "980001"))).toBe("998");
    expect(s(openOf(fifo, "980001")[0]?.cost)).toBe("4001");
    // Put zu 3 $ zurückgekauft: 299 − 101
    expect(s(realizedOf(fifo, "980101"))).toBe("198");
    expect(s(openOf(fifo, "980101")[0]?.cost)).toBe("-199");
  });

  it("LOFO schließt die Lots mit dem niedrigsten Einstand je Stück", () => {
    // 5.999 − 4.001 (Lot zu 40 $); offen bleibt das Lot zu 50 $
    expect(s(realizedOf(lofo, "980001"))).toBe("1998");
    expect(s(openOf(lofo, "980001")[0]?.cost)).toBe("5001");
    expect(s(openOf(lofo, "980001")[0]?.quantity)).toBe("100");
    // Short-Puts: niedrigste Prämie zuerst (2 $): 199 − 101
    expect(s(realizedOf(lofo, "980101"))).toBe("98");
    expect(s(openOf(lofo, "980101")[0]?.cost)).toBe("-299");
    const camp = lofo.campaigns.find((c) => c.symbol === "LOT");
    expect(s(camp?.stock.avgCost)).toBe("50.01");
  });

  it("effektiver Einstiegspreis = −Σ Cashflow der Historie je Aktie", () => {
    const camp = fifo.campaigns.find((c) => c.symbol === "LOT");
    // −5.001 − 4.001 + 5.999 + 299 + 199 − 101 = −2.606 → 26,06 $ je Aktie
    expect(s(camp?.history.cashflow.total)).toBe("-2606");
    expect(s(camp?.history.effectiveCost)).toBe("26.06");
    expect(camp?.history.effectiveIfAssigned).toBe(false);
  });

  it("Ø Kaufwert = Einstand der offenen Aktien − realisierte Aktienergebnisse", () => {
    // FIFO: 4.001 − 998; LOFO: 5.001 − 1.998 → beide 3.003 (= −Σ Aktien-Cashflow)
    for (const a of [fifo, lofo]) {
      const camp = a.campaigns.find((c) => c.symbol === "LOT");
      expect(s(camp?.history.realizedStocks)).toBe(s(realizedOf(a, "980001")));
      expect(s(camp?.history.stockNetCost)).toBe("3003");
      expect(s(camp?.history.stockNetAvg)).toBe("30.03");
    }
  });

  it("der Abgleich mit IBKR bleibt auch bei LOFO bei FIFO", () => {
    expect(lofo.reconciliation.ok).toBe(true);
    expect(lofo.reconciliation.realized).toEqual([]);
  });
});

describe("Fixture trade-confirms (vorläufige Ausführungen des laufenden Tages)", () => {
  const report = parseFlexXml(readFixture("synthetic/lot-methods.xml"));
  const tcf = parseTradeConfirmXml(readFixture("synthetic/trade-confirms.xml"));
  const statement = report.statements[0];
  if (!statement) throw new Error("Fixture ohne FlexStatement");
  const input = toCoreInput({
    ...report,
    statements: [
      {
        ...statement,
        provisionalTrades: tcf.confirms.map((c) => confirmAsTrade(c.key, c.raw, "1")),
      },
    ],
  });
  const a = analyze(input);

  it("liest nur Ausführungen, Feldnamen wie in der Kontoumsatz-Query", () => {
    expect(tcf.skipped).toBe(2);
    expect(tcf.confirms.map((c) => c.key)).toEqual([
      "5400000010",
      "5400000011",
      "5400000012",
      "5400000006",
    ]);
    const t = confirmAsTrade("5400000011", tcf.confirms[1]?.raw ?? {});
    // Menge im Vorzeichen von Buy/Sell, Code → Eröffnung/Schließung und Notes
    expect(t.quantity).toBe("-40");
    expect(t.tradePrice).toBe("58");
    expect(t.ibCommission).toBe("-1");
    expect(t.ibOrderID).toBe("7400000010");
    expect(t.openCloseIndicator).toBe("C");
    expect(t.notes).toBe("P");
  });

  it("übernimmt nur Bestätigungen, die die Tagesabrechnung noch nicht enthält", () => {
    const provisional = input.executions.filter((e) => e.provisional).map((e) => e.key);
    expect(provisional).toEqual(["5400000010", "5400000011", "5400000012"]);
    expect(input.executions.find((e) => e.key === "5400000006")?.provisional).toBeUndefined();
  });

  it("schließt die Positionen und fasst Teilausführungen zu einer Order zusammen", () => {
    expect(a.fifo.openLots).toEqual([]);
    const order = a.orders.find((o) => o.orderId === "7400000010");
    expect(s(order?.quantity)).toBe("-100");
    expect(order?.partial).toBe(true);
    // FIFO: 5.798 − 4.001 (Lot zu 40 $)
    expect(s(order?.realized)).toBe("1797");
    const put = a.orders.find((o) => o.orderId === "7400000012");
    // Put zu 2 $: 199 − 51
    expect(s(put?.realized)).toBe("148");
  });

  it("der Abgleich vergleicht nur mit der letzten Tagesabrechnung", () => {
    expect(a.reconciliation.ok).toBe(true);
  });
});
