import { type Campaign, Decimal } from "@vtj/core";
import { describe, expect, it } from "vitest";
import { consolidateClosed } from "./closed-positions";

const d = (v: string) => new Decimal(v);
const stats = (kind: "-P" | "-C", expired: string, assigned: string, closed: string) => {
  const share = (c: string) => ({ contracts: d(c), share: d("0") });
  return {
    kind,
    total: d(expired).plus(assigned).plus(closed),
    expired: share(expired),
    assigned: share(assigned),
    closed: share(closed),
  };
};

const campaign = (
  accountId: string,
  underlyingKey: string,
  first: string,
  last: string,
  cash: [string, string, string],
  extra: Partial<Campaign> = {},
): Campaign =>
  ({
    id: `${accountId}|${underlyingKey}|${first}`,
    accountId,
    underlyingKey,
    symbol: underlyingKey.toUpperCase(),
    currency: "USD",
    status: "closed",
    firstDateTime: `${first}T10:00:00`,
    lastDateTime: `${last}T15:00:00`,
    firstDate: first,
    lastDate: last,
    holdingDays: 0,
    orderCount: 2,
    cashflow: { total: d(cash[0]), options: d(cash[1]), stocks: d(cash[2]) },
    realized: d(cash[0]),
    optionStats: [],
    stock: { quantity: d("0") },
    ...extra,
  }) as unknown as Campaign;

describe("Abgeschlossene Positionen je Basiswert", () => {
  it("fasst alle Runden eines Basiswerts über Depots zusammen", () => {
    const rows = consolidateClosed([
      campaign("U1", "amzn", "2023-03-07", "2023-04-01", ["100", "100", "0"], {
        optionStats: [stats("-P", "1", "0", "0")],
      }),
      campaign("U1", "amzn", "2024-01-10", "2024-06-30", ["250.5", "150.5", "100"], {
        orderCount: 5,
        optionStats: [stats("-P", "0", "1", "0"), stats("-C", "1", "0", "0")],
      }),
      campaign("U2", "amzn", "2025-02-01", "2026-04-01", ["-50", "-50", "0"], { orderCount: 1 }),
      campaign("U1", "msft", "2024-04-24", "2024-10-30", ["1141.29", "0", "1141.29"]),
    ]);
    expect(rows.map((r) => r.symbol).sort()).toEqual(["AMZN", "MSFT"]);
    const amzn = rows.find((r) => r.symbol === "AMZN");
    expect(amzn).toMatchObject({
      firstDate: "2023-03-07",
      lastDate: "2026-04-01",
      holdingDays: 1121,
      orderCount: 8,
      campaignCount: 3,
      accountIds: ["U1", "U2"],
      hasStock: true,
    });
    expect(amzn?.cashflow.total.toString()).toBe("300.5");
    expect(amzn?.cashflow.options.toString()).toBe("200.5");
    expect(amzn?.cashflow.stocks.toString()).toBe("100");
    expect(
      amzn?.optionStats.map((s) => [s.kind, s.expired.toString(), s.assigned.toString()]),
    ).toEqual([
      ["-P", "1", "1"],
      ["-C", "1", "0"],
    ]);
  });

  it("lässt Basiswerte mit offener Position weg", () => {
    const rows = consolidateClosed([
      campaign("U1", "tsla", "2024-02-06", "2024-05-01", ["10", "10", "0"]),
      campaign("U1", "tsla", "2025-01-01", "2025-08-08", ["0", "0", "0"], { status: "open" }),
      campaign("U1", "pltr", "2025-06-17", "2025-07-02", ["856.95", "856.95", "0"]),
    ]);
    expect(rows.map((r) => r.symbol)).toEqual(["PLTR"]);
    expect(rows[0]?.hasStock).toBe(false);
  });
});
