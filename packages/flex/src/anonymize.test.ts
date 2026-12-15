import { describe, expect, it } from "vitest";
import { FlexAnonymizer } from "./anonymize.ts";
import { readFixture } from "./fixtures.ts";
import { parseFlexXml } from "./parser.ts";

describe("Anonymisierung", () => {
  it("ersetzt Konten, Namen und IDs, Zahlen bleiben gleich", () => {
    const input = readFixture("synthetic/master-account.xml");
    const out = new FlexAnonymizer().anonymize(input);

    for (const secret of [
      "U9000002",
      "U9000003",
      "Muster GmbH",
      "gmbh@example.com",
      "5000000201",
      "Muster Advisor",
    ]) {
      expect(out).not.toContain(secret);
    }

    const before = parseFlexXml(input);
    const after = parseFlexXml(out);
    const [a, b] = after.statements;
    expect(a?.accountId).toBe("U0000001");
    expect(b?.accountId).toBe("U0000002");
    // Interne Überträge zeigen weiter auf das richtige (neue) Gegenkonto.
    expect(a?.transfers[0]?.account).toBe(b?.accountId);
    expect(a?.transfers[0]?.raw.description).toBe(`Internal transfer to ${b?.accountId}`);
    expect(a?.trades[0]?.netCash).toBe(before.statements[0]?.trades[0]?.netCash);
    expect(a?.trades[0]?.symbol).toBe("RUT   260116P02060000");
    expect(a?.accountInfo?.name).toBe("Anonymisiert");
  });

  it("bleibt über mehrere Dateien konsistent", () => {
    const anon = new FlexAnonymizer();
    const xml = readFixture("synthetic/single-account.xml");
    const first = parseFlexXml(anon.anonymize(xml));
    const second = parseFlexXml(anon.anonymize(xml));
    expect(second.statements[0]?.accountId).toBe(first.statements[0]?.accountId);
    expect(second.statements[0]?.trades.map((t) => t.key)).toEqual(
      first.statements[0]?.trades.map((t) => t.key),
    );
    // Lots verweisen weiter auf ihren schließenden Trade.
    const s = first.statements[0];
    expect(s?.closedLots[0]?.tradeID).toBe(s?.trades[3]?.tradeID);
  });

  it("neutralisiert Beschreibungen von Ein- und Auszahlungen", () => {
    const xml = readFixture("synthetic/single-account.xml").replace(
      "CASH RECEIPTS / ELECTRONIC FUND TRANSFERS",
      "TRANSFER FROM ERIKA MUSTERFRAU DE89370400440532013000",
    );
    const out = new FlexAnonymizer().anonymize(xml);
    expect(out).not.toContain("DE89370400440532013000");
    expect(out).not.toContain("Musterstadt");
  });
});
