import { describe, expect, it } from "vitest";
import {
  addDays,
  daysInclusive,
  parseFlexDate,
  parseFlexDateTime,
  planBlocks,
  todayInBerlin,
  toFlexDate,
} from "./dates.ts";

describe("Flex-Daten", () => {
  it("liest Datum und Uhrzeit in den üblichen Formaten", () => {
    expect(parseFlexDate("20250315")).toBe("2025-03-15");
    expect(parseFlexDate("2025-03-15")).toBe("2025-03-15");
    expect(parseFlexDate("")).toBeNull();
    expect(() => parseFlexDate("20251345")).toThrow();
    expect(parseFlexDateTime("20250912;154512")).toBe("2025-09-12T15:45:12");
    expect(parseFlexDateTime("2025-09-12, 15:45:12")).toBe("2025-09-12T15:45:12");
    expect(parseFlexDateTime("20250203")).toBe("2025-02-03T00:00:00");
    expect(toFlexDate("2025-01-02")).toBe("20250102");
  });

  it("rechnet Tage über Schaltjahre", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(daysInclusive("2024-01-01", "2024-12-31")).toBe(366);
  });

  it("teilt die Historie in 365-Tage-Blöcke, ältester zuerst", () => {
    const blocks = planBlocks("2019-03-15", "2021-06-30");
    expect(blocks).toEqual([
      { from: "2019-03-15", to: "2020-03-13" },
      { from: "2020-03-14", to: "2021-03-13" },
      { from: "2021-03-14", to: "2021-06-30" },
    ]);
    for (const b of blocks) expect(daysInclusive(b.from, b.to)).toBeLessThanOrEqual(365);
    expect(planBlocks("2025-01-02", "2025-01-01")).toEqual([]);
  });

  it("gleiche Blockgrenzen, wenn der Backfill später fortgesetzt wird", () => {
    const early = planBlocks("2019-03-15", "2020-05-01");
    const later = planBlocks("2019-03-15", "2022-01-01");
    expect(later.slice(0, 1)).toEqual(early.slice(0, 1));
  });

  it("bestimmt das heutige Datum in Berlin", () => {
    expect(todayInBerlin(new Date("2025-12-31T23:30:00Z"))).toBe("2026-01-01");
  });
});
