import { describe, expect, it } from "vitest";
import { add, convert, formatMoney, isDisplayCurrency, money, subtract, sum } from "./money.ts";

describe("money", () => {
  it("rechnet ohne Float-Fehler", () => {
    const r = add(money("0.1", "USD"), money("0.2", "USD"));
    expect(r.amount.toString()).toBe("0.3");
  });

  it("lehnt number-Beträge ab", () => {
    expect(() => money(0.1 as unknown as string, "USD")).toThrow(/number/);
  });

  it("lehnt gemischte Währungen ab", () => {
    expect(() => subtract(money("1", "USD"), money("1", "EUR"))).toThrow(/Währungen/);
  });

  it("summiert", () => {
    expect(sum([money("50.06", "USD"), money("-1.05", "USD")], "USD").amount.toString()).toBe(
      "49.01",
    );
  });

  it("rechnet mit Tageskurs um", () => {
    const eur = convert(money("100", "USD"), "EUR", "0.9123");
    expect(eur.currency).toBe("EUR");
    expect(eur.amount.toString()).toBe("91.23");
  });

  it("formatiert im deutschen Format", () => {
    expect(formatMoney(money("1234567.891", "EUR"))).toBe("1.234.567,89 €");
    expect(formatMoney(money("-50.06", "USD"))).toBe("-50,06 $");
  });

  it("kennt die Anzeigewährungen", () => {
    expect(isDisplayCurrency("EUR")).toBe(true);
    expect(isDisplayCurrency("CHF")).toBe(false);
  });
});
