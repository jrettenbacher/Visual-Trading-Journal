import { Decimal } from "@vtj/core";
import { describe, expect, it } from "vitest";
import {
  fmtDaysUntil,
  fmtExpiry,
  fmtMoney,
  fmtNumber,
  fmtPercent,
  fmtPeriod,
  fmtQuantity,
  fmtRelativeDate,
  fmtShortDate,
} from "./format";

describe("Anzeigeformate", () => {
  it("formatiert Beträge im deutschen Format wie die Vorlage", () => {
    expect(fmtMoney(new Decimal("-10710.334"), "USD")).toBe("-$10.710,33");
    expect(fmtMoney("73438.155", "EUR")).toBe("73.438,16 €");
    expect(fmtMoney("-0.004", "EUR")).toBe("0,00 €");
    expect(fmtMoney("12.5", "CHF", 0)).toBe("13 CHF");
    expect(fmtNumber("1234567.891", 1)).toBe("1.234.567,9");
    expect(fmtQuantity("-600")).toBe("-600");
    expect(fmtQuantity("0.5")).toBe("0,5");
  });

  it("zeigt Anteile als Prozent", () => {
    expect(fmtPercent("0.0835")).toBe("8,35 %");
    expect(fmtPercent("-4.27", 1)).toBe("-427,0 %");
  });

  it("zeigt Daten relativ zu heute", () => {
    const today = "2026-12-15";
    expect(fmtRelativeDate("2026-12-15", today)).toBe("heute");
    expect(fmtRelativeDate("2026-12-14", today)).toBe("gestern");
    expect(fmtRelativeDate("2026-12-11", today)).toBe("Freitag");
    expect(fmtRelativeDate("2026-12-04", today)).toBe("4.12.");
    expect(fmtShortDate("2023-03-07", today)).toBe("7.3.'23");
  });

  it("zeigt Verfall, Restlaufzeit und Zeiträume", () => {
    expect(fmtExpiry("2026-12-14", "2026-12-01")).toBe("14.Dez.");
    expect(fmtExpiry("2027-01-15", "2026-12-01")).toBe("15.Jan.'27");
    expect(fmtDaysUntil("2026-12-19", "2026-12-15")).toBe("in 4 Tagen");
    expect(fmtPeriod("2026-12")).toBe("Dez. 26");
    expect(fmtPeriod("2026-W51")).toBe("KW 51 '26");
    expect(fmtPeriod("2026")).toBe("2026");
  });
});
