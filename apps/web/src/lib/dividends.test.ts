import { Decimal } from "@vtj/core";
import { describe, expect, it } from "vitest";
import { cashRowLabel, dividendRows, isDividend } from "./dividends";
import type { Portfolio } from "./portfolio";

const cash = (key: string, type: string, amount: string, extra: Record<string, unknown> = {}) => ({
  key,
  accountId: "U1",
  type,
  description: `${type} ACME`,
  date: "2025-06-10",
  dateTime: "2025-06-10T20:20:00",
  currency: "USD",
  amount: new Decimal(amount),
  fxRateToBase: null,
  conid: "900001",
  symbol: "ACME",
  ...extra,
});

const portfolio = (rows: ReturnType<typeof cash>[]) =>
  ({ input: { cashTransactions: rows }, ibkrIds: new Set(["U1"]) }) as unknown as Portfolio;

describe("Dividenden in der Trade-Liste", () => {
  it("fasst Dividende und Quellensteuer je Basiswert und Tag zusammen", () => {
    const rows = dividendRows(
      portfolio([
        cash("d1", "Dividends", "50"),
        cash("t1", "Withholding Tax", "-7.5"),
        cash("i1", "Broker Interest Received", "3", { conid: null, symbol: null }),
        cash("d2", "Dividends", "20", { accountId: "U2" }),
        cash("d3", "Dividends", "12", { date: "2025-09-10", dateTime: "2025-09-10T20:20:00" }),
      ]),
    );
    expect(rows).toHaveLength(2);
    const june = rows.find((r) => r.date === "2025-06-10");
    expect(june).toMatchObject({ symbol: "ACME", refKey: "U1|d1", currency: "USD" });
    expect(june?.gross.toString()).toBe("50");
    expect(june?.tax.toString()).toBe("-7.5");
    expect(june?.netCash.toString()).toBe("42.5");
    expect(june && isDividend(june)).toBe(true);
  });

  it("zeigt Kommissionsanpassungen als eigene Zeile", () => {
    const rows = dividendRows(
      portfolio([
        cash("c1", "Commission Adjustments", "-0.2", { symbol: "TQQQ", conid: "72539702" }),
        cash("c2", "Commission Adjustments", "-1", { conid: null, symbol: null }),
      ]),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cashKind: "commission", symbol: "TQQQ" });
    expect(rows[0]?.netCash.toString()).toBe("-0.2");
    expect(rows[0] && cashRowLabel(rows[0])).toBe("Kommissionsanpassung");
  });
});
