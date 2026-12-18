import { describe, expect, it } from "vitest";
import { isDailyImportDue } from "./schedule.ts";

describe("Planung des täglichen Imports", () => {
  it("startet ab 07:30 Uhr Berliner Zeit einmal am Tag", () => {
    const at = (iso: string) => new Date(iso);
    // 06:20 UTC = 07:20 MEZ: zu früh
    expect(isDailyImportDue(null, at("2026-01-05T06:20:00Z"))).toBe(false);
    expect(isDailyImportDue(null, at("2026-01-05T06:40:00Z"))).toBe(true);
    expect(isDailyImportDue(at("2026-01-05T06:35:00Z"), at("2026-01-05T09:00:00Z"))).toBe(false);
    expect(isDailyImportDue(at("2026-01-05T05:00:00Z"), at("2026-01-05T09:00:00Z"))).toBe(true);
    expect(isDailyImportDue(at("2026-01-04T20:00:00Z"), at("2026-01-05T06:40:00Z"))).toBe(true);
    // Sommerzeit: 05:40 UTC = 07:40 MESZ
    expect(isDailyImportDue(null, at("2026-07-01T05:40:00Z"))).toBe(true);
  });
});
