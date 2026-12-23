import { describe, expect, it } from "vitest";
import { gridPlan } from "./grid.ts";
import { Decimal } from "./money.ts";

const d = (v: string) => new Decimal(v);
const plan = (levels = 9, contractsPerLevel = 1) =>
  gridPlan({ initial: d("200"), step: d("0.05"), levels, contractsPerLevel });

describe("Grid-Plan", () => {
  it("setzt jedes Level unter das vorherige, nicht unter den Startpreis", () => {
    expect(
      plan(3).map((r) => [r.level, r.price.toString(), r.breakeven.toDecimalPlaces(4).toString()]),
    ).toEqual([
      [0, "200", "200"],
      [1, "190", "195"],
      [2, "180.5", "190.1667"],
      [3, "171.475", "185.4938"],
    ]);
  });

  it("rechnet Kapital, Abstand zum Breakeven und Rückgang", () => {
    const rows = plan(2, 2);
    expect(rows.map((r) => r.capital.toString())).toEqual(["40000", "38000", "36100"]);
    expect(rows.at(-1)?.cumulative.toString()).toBe("114100");
    // (200 + 190) / 2 = 195, vom Level 190 aus 2,63 %
    expect(rows[1]?.distance.toDecimalPlaces(4).toString()).toBe("0.0263");
    expect(rows[2]?.drop.toString()).toBe("0.0975");
  });

  it("deckt mit 9 Leveln zu 5 % rund 37 % Rückgang ab und braucht 14 für 50 %", () => {
    expect(plan(9)).toHaveLength(10);
    expect(plan(9).at(-1)?.drop.toDecimalPlaces(2).toString()).toBe("0.37");
    expect(plan(13).at(-1)?.drop.lt("0.5")).toBe(true);
    expect(plan(14).at(-1)?.drop.gt("0.5")).toBe(true);
  });

  it("lehnt unsinnige Eingaben ab", () => {
    const p = { initial: d("100"), step: d("0.05"), levels: 3, contractsPerLevel: 1 };
    expect(() => gridPlan({ ...p, initial: d("0") })).toThrow();
    expect(() => gridPlan({ ...p, step: d("1") })).toThrow();
    expect(() => gridPlan({ ...p, levels: 1.5 })).toThrow();
    expect(() => gridPlan({ ...p, contractsPerLevel: 0 })).toThrow();
  });
});
