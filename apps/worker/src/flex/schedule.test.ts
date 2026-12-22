import { describe, expect, it } from "vitest";
import { isConfirmImportDue, isDailyImportDue } from "./schedule.ts";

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

describe("Planung der Handelsbestätigungen", () => {
  it("werktags 15:30 bis 23:00 Uhr Berliner Zeit alle 30 Minuten", () => {
    const at = (iso: string) => new Date(iso);
    // Montag 5.1.2026: 14:20 UTC = 15:20 MEZ zu früh, 14:40 UTC passt
    expect(isConfirmImportDue(null, at("2026-01-05T14:20:00Z"))).toBe(false);
    expect(isConfirmImportDue(null, at("2026-01-05T14:40:00Z"))).toBe(true);
    expect(isConfirmImportDue(at("2026-01-05T14:40:00Z"), at("2026-01-05T14:55:00Z"))).toBe(false);
    expect(isConfirmImportDue(at("2026-01-05T14:40:00Z"), at("2026-01-05T15:10:00Z"))).toBe(true);
    // 22:10 UTC = 23:10 MEZ: vorbei
    expect(isConfirmImportDue(null, at("2026-01-05T22:10:00Z"))).toBe(false);
    // Samstag
    expect(isConfirmImportDue(null, at("2026-01-10T16:00:00Z"))).toBe(false);
  });
});
