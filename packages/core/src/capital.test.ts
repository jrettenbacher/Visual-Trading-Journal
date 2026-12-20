import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import { capitalByUnderlying, capitalOverview, type Holding } from "./capital.ts";
import { FxTable } from "./fx.ts";
import { money } from "./money.ts";
import { option, stock } from "./test-helpers.ts";

const d = (v: string) => new Decimal(v);
const fx = new FxTable([{ date: "2026-12-15", from: "USD", to: "EUR", rate: d("0.931") }]);

const RUT = { ...stock("RUT", "416904"), assetCategory: "IND" };
const TQQQ = stock("TQQQ", "72539702");
const holdingsFromScreenshot: Holding[] = [
  // RUT −2 C 3090: gebunden 2 × 100 × 3090 = 618.000 $, auch bei Index-Optionen
  {
    accountId: "U1",
    instrument: option(RUT, "r1", "C", "3090", "2026-12-18"),
    quantity: d("-2"),
    cost: d("-5000"),
  },
  // TQQQ: 200 Aktien decken die beiden Calls, der Put bindet 43 × 100 = 4.300 $
  { accountId: "U1", instrument: TQQQ, quantity: d("200"), cost: d("10000") },
  {
    accountId: "U1",
    instrument: option(TQQQ, "t1", "C", "60", "2026-12-18"),
    quantity: d("-2"),
    cost: d("-100"),
  },
  {
    accountId: "U1",
    instrument: option(TQQQ, "t2", "P", "43", "2026-12-18"),
    quantity: d("-1"),
    cost: d("-50"),
  },
];

describe("Kapitalbindung", () => {
  it("rechnet Strike × Multiplikator × Kontrakte und lässt gedeckte Calls frei", () => {
    const caps = capitalByUnderlying(holdingsFromScreenshot);
    const rut = caps.find((c) => c.symbol === "RUT");
    const tqqq = caps.find((c) => c.symbol === "TQQQ");
    expect(rut?.bound.toString()).toBe("618000");
    expect(tqqq?.bound.toString()).toBe("4300");
    expect(tqqq?.byType["-C"].toString()).toBe("0");
    expect(tqqq?.invested.toString()).toBe("10000");
  });

  it("ergibt in EUR die Werte der Depotübersicht (575.358 € für RUT)", () => {
    const o = capitalOverview({
      holdings: holdingsFromScreenshot,
      cash: [],
      currency: "EUR",
      fx,
      date: "2026-12-15",
    });
    expect(o.byUnderlying[0]?.symbol).toBe("RUT");
    expect(o.byUnderlying[0]?.amount.amount.toString()).toBe("575358");
    // 4.300 $ × 0,931
    expect(o.byType["-P"].amount.toString()).toBe("4003.3");
  });

  it("trifft Cashquote und Hebel aus dem Screenshot vom 15.12.2026", () => {
    // Werte der Depotübersicht in EUR: investiert 76.598, gebunden 579.361, Cash 47.849
    const EUR = (s: string) => ({ ...stock(s, s, "EUR") });
    const holdings: Holding[] = [
      { accountId: "U1", instrument: EUR("A"), quantity: d("1"), cost: d("76598") },
      {
        accountId: "U1",
        instrument: option(EUR("B"), "b1", "P", "579361", "2026-12-18", "1"),
        quantity: d("-1"),
        cost: d("0"),
      },
    ];
    const o = capitalOverview({
      holdings,
      cash: [money("47849", "EUR")],
      currency: "EUR",
      fx,
      date: "2026-12-15",
    });
    expect(o.free.amount.toString()).toBe("-531512");
    expect(o.leveraged.amount.toString()).toBe("531512");
    expect(o.cashAndInvestments.amount.toString()).toBe("124447");
    expect(o.cashRatio?.times(100).toFixed(1)).toBe("-427.1");
    expect(o.leverage?.toFixed(1)).toBe("5.3");
  });
});
