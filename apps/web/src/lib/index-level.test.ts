import { Decimal } from "@vtj/core";
import { describe, expect, it } from "vitest";
import { indexLevelOf } from "./index-level";

const quotes = new Map([
  [
    "IWM",
    { price: new Decimal("267.59"), currency: "USD", quotedAt: new Date("2026-12-21T20:59:00Z") },
  ],
]);

describe("genäherter Indexstand", () => {
  it("rechnet RUT aus IWM und nennt Quelle und Zeitpunkt", () => {
    const level = indexLevelOf("RUT", quotes);
    expect(level?.value.toString()).toBe("2691.9554");
    expect(level?.hint).toContain("IWM");
    expect(level?.hint).toContain("21.12.2026, 21:59 Uhr");
  });

  it("liefert nichts ohne Fondskurs und für Aktien", () => {
    expect(indexLevelOf("SPX", quotes)).toBeNull();
    expect(indexLevelOf("IWM", quotes)).toBeNull();
    expect(indexLevelOf("NVDA", quotes)).toBeNull();
  });
});
