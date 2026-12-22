import { describe, expect, it } from "vitest";
import { estimateIndexLevel, indexProxy } from "./index-proxy.ts";
import { Decimal } from "./money.ts";

describe("Näherung der Indexstände", () => {
  // Wochenschlusskurse aus dem Zeitraum, aus dem die Faktoren stammen.
  it.each([
    ["RUT", "250.79", "2529.42"],
    ["RUT", "266.81", "2687.17"],
    ["SPX", "727.39", "7301.33"],
    ["SPX", "648.57", "6506.49"],
  ])("%s aus %s liegt höchstens 0,5 %% neben %s", (symbol, etf, index) => {
    const level = estimateIndexLevel(symbol, new Decimal(etf));
    const deviation = level?.div(index).minus(1).abs();
    expect(deviation?.lte("0.005")).toBe(true);
  });

  it("kennt nur Indizes mit Fonds", () => {
    expect(indexProxy("RUT")?.etf).toBe("IWM");
    expect(indexProxy("SPX")?.etf).toBe("SPY");
    expect(estimateIndexLevel("NVDA", new Decimal("180"))).toBeNull();
    expect(estimateIndexLevel("constructor", new Decimal("1"))).toBeNull();
  });
});
