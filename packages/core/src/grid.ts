import { Decimal } from "./money.ts";

/**
 * Grid-Plan: vorab festgelegte Einstiegsstufen eines Basiswerts. Jedes Level
 * liegt den Abstand unter dem vorherigen Level (nicht unter dem Startpreis),
 * 9 Level zu 5 % decken deshalb 37 % Rückgang ab, nicht 45 %.
 */
export interface GridParams {
  /** Kurs von Level 0. */
  initial: Decimal;
  /** Abstand zum vorherigen Level als Anteil, 0,05 = 5 %. */
  step: Decimal;
  /** Anzahl Level unterhalb des Startpreises. */
  levels: number;
  contractsPerLevel: number;
}

export interface GridLevel {
  level: number;
  /** Ungerundet; gerundet wird in der Anzeige. */
  price: Decimal;
  /** Kapital für die Kontrakte dieses Levels. */
  capital: Decimal;
  /** Kapital bis einschließlich dieses Levels. */
  cumulative: Decimal;
  /** Durchschnittlicher Einstand, wenn alle Level bis hier eingebucht sind. */
  breakeven: Decimal;
  /** Nötiger Anstieg vom Level bis zum Breakeven als Anteil. */
  distance: Decimal;
  /** Rückgang ab Startpreis als Anteil (positiv). */
  drop: Decimal;
}

export const GRID_MAX_LEVELS = 50;
export const SHARES_PER_CONTRACT = 100;

export function gridPlan(p: GridParams): GridLevel[] {
  if (!p.initial.gt(0) || !p.step.gt(0) || !p.step.lt(1)) {
    throw new Error("Grid-Plan: Startpreis und Abstand müssen positiv sein, Abstand unter 100 %");
  }
  for (const n of [p.levels, p.contractsPerLevel]) {
    if (!Number.isInteger(n) || n < 1) throw new Error("Grid-Plan: Anzahl muss ganzzahlig sein");
  }
  const shares = p.contractsPerLevel * SHARES_PER_CONTRACT;
  const rows: GridLevel[] = [];
  let price = p.initial;
  let cumulative = new Decimal(0);
  for (let level = 0; level <= Math.min(p.levels, GRID_MAX_LEVELS); level++) {
    if (level > 0) price = price.times(new Decimal(1).minus(p.step));
    const capital = price.times(shares);
    cumulative = cumulative.plus(capital);
    const breakeven = cumulative.div(shares * (level + 1));
    rows.push({
      level,
      price,
      capital,
      cumulative,
      breakeven,
      distance: breakeven.div(price).minus(1),
      drop: new Decimal(1).minus(price.div(p.initial)),
    });
  }
  return rows;
}
