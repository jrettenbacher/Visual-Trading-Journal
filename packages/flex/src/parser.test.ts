import { describe, expect, it } from "vitest";
import { readFixture } from "./fixtures.ts";
import { FlexParseError, parseFlexXml } from "./parser.ts";

describe("Parser für Activity Flex", () => {
  it("liest ein Einzelkonto mit allen Abschnitten", () => {
    const report = parseFlexXml(readFixture("synthetic/single-account.xml"));
    expect(report.type).toBe("AF");
    expect(report.statements).toHaveLength(1);
    const s = report.statements[0];
    if (!s) throw new Error("kein Statement");

    expect(s.accountId).toBe("U9000001");
    expect(s.fromDate).toBe("2025-01-01");
    expect(s.accountInfo).toMatchObject({
      currency: "EUR",
      dateOpened: "2019-03-15",
      accountType: "Individual",
    });

    expect(s.trades).toHaveLength(5);
    const sto = s.trades[0];
    expect(sto).toMatchObject({
      key: "5000000001",
      conid: "900102",
      putCall: "P",
      strike: "470",
      expiry: "2025-10-17",
      multiplier: "100",
      dateTime: "2025-09-12T15:45:12",
      quantity: "-1",
      tradePrice: "8.2",
      ibCommission: "-1.05",
      openCloseIndicator: "O",
    });
    expect(typeof sto?.netCash).toBe("string");
    expect(sto?.raw.exchange).toBe("CBOE");
    expect(s.trades.filter((t) => t.notes?.split(";").includes("A"))).toHaveLength(2);

    expect(s.closedLots).toHaveLength(2);
    expect(s.closedLots[0]?.key).toMatch(/^h:/);
    expect(s.closedLots[0]?.key).not.toBe(s.closedLots[1]?.key);
    expect(s.optionEvents.map((e) => e.transactionType)).toEqual(["Assignment", "Buy"]);
    expect(s.cashTransactions.map((c) => [c.type, c.amount, c.key])).toEqual([
      ["Deposits/Withdrawals", "10000", "6000000101"],
      ["Dividends", "100", "6000000102"],
      ["Withholding Tax", "-15", "6000000103"],
      ["Broker Interest Received", "14.2", "6000000104"],
    ]);
    expect(s.openPositions.map((p) => [p.key, p.position])).toEqual([
      ["2025-12-31|900001|Long", "200"],
      ["2025-12-31|900101|Short", "-1"],
    ]);
    expect(s.navs.map((n) => [n.reportDate, n.total])).toEqual([
      ["2025-12-29", "110759.9"],
      ["2025-12-30", "111444.6"],
      ["2025-12-31", "112430.55"],
    ]);
    expect(s.changeInNav?.endingValue).toBe("112430.55");
    expect(s.conversionRates).toHaveLength(2);
    expect(s.instruments.map((i) => i.conid).sort()).toEqual(["900001", "900101", "900102"]);
    expect(s.instruments.find((i) => i.conid === "900101")).toMatchObject({
      underlyingConid: "900001",
      putCall: "C",
    });

    expect(report.skippedElements).toEqual({ "Trades/Order": 1 });
    expect(report.unknownFields.Trade).toContain("acctAlias");
  });

  it("verteilt ein Master-Konto auf seine Unterkonten", () => {
    const report = parseFlexXml(readFixture("synthetic/master-account.xml"));
    expect(report.statements.map((s) => s.accountId)).toEqual(["U9000002", "U9000003"]);
    const [a, b] = report.statements;
    expect(a?.trades).toHaveLength(1);
    expect(a?.transfers[0]).toMatchObject({
      direction: "OUT",
      cashTransfer: "-20000",
      account: "U9000003",
    });
    expect(b?.transfers[0]).toMatchObject({ direction: "IN", cashTransfer: "20000" });
    expect(b?.trades).toHaveLength(0);
    expect(b?.accountInfo?.dateOpened).toBe("2022-01-10");
  });

  it("ergibt dasselbe Ergebnis bei erneutem Lesen (stabile Schlüssel)", () => {
    const xml = readFixture("synthetic/single-account.xml");
    const keys = (r: ReturnType<typeof parseFlexXml>) =>
      r.statements.flatMap((s) => s.closedLots.map((l) => l.key));
    expect(keys(parseFlexXml(xml))).toEqual(keys(parseFlexXml(xml)));
  });

  it("hält inhaltsgleiche Zeilen ohne IBKR-ID auseinander", () => {
    const xml = readFixture("synthetic/single-account.xml");
    const lot = /<Lot [^>]*openDateTime="20250912;154512"[^>]*\/>/.exec(xml)?.[0] ?? "";
    expect(lot).not.toBe("");
    const s = parseFlexXml(xml.replace(lot, `${lot}\n${lot}`)).statements[0];
    const keys = s?.closedLots.map((l) => l.key) ?? [];
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(keys[1]).toBe(`${keys[0]}#2`);
  });

  it("lehnt kaputte oder falsche Dateien mit klarer Meldung ab", () => {
    expect(() => parseFlexXml("<html></html>")).toThrow(FlexParseError);
    expect(() =>
      parseFlexXml('<FlexQueryResponse type="TCF"><FlexStatements/></FlexQueryResponse>'),
    ).toThrow(/Activity Flex/);
    const bad = readFixture("synthetic/single-account.xml").replace(
      'tradePrice="8.2"',
      'tradePrice="abc"',
    );
    expect(() => parseFlexXml(bad)).toThrow(/Trade: ungültige Zeile \(tradePrice/);
  });
});
