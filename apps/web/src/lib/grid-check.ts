import {
  type Campaign,
  type CampaignLeg,
  Decimal,
  daysBetween,
  type Execution,
  type GridLevel,
  type GridParams,
  gridPlan,
  type IsoDate,
  isOption,
  type Lot,
  type LotMethod,
  SHARES_PER_CONTRACT,
  type SplitInput,
} from "@vtj/core";
import { fmtDate, fmtNumber } from "./format";

/**
 * Regelprüfung einer Position mit Grid-Plan: spielt die Ausführungen nach und
 * vergleicht jeden Short Put und Covered Call mit dem damals gültigen Plan
 * (`gridHistory`), dazu der heutige Stand (`gridStatus`). Reine Funktionen;
 * Hinweise sind nur Anzeige und gehen nie in den Rechenkern ein.
 */

export interface GridPlan extends GridParams {
  startedOn: IsoDate;
  note: string | null;
}

export type Severity = "critical" | "warning" | "info";

export interface Finding {
  severity: Severity;
  text: string;
  /** Handelstag; null = heutiger Stand. */
  date: IsoDate | null;
}

const ZERO = new Decimal(0);
const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const price = (v: Decimal) => fmtNumber(v);

export function bySeverity(a: Finding, b: Finding): number {
  return RANK[a.severity] - RANK[b.severity] || (b.date ?? "").localeCompare(a.date ?? "");
}

/** Plan, der an einem Tag galt; null vor dem ersten. `grids` ist nach Beginn aufsteigend sortiert. */
export function gridAt<T extends { startedOn: IsoDate }>(
  grids: readonly T[],
  date: IsoDate,
): T | null {
  return grids.findLast((g) => g.startedOn <= date) ?? null;
}

function nearest(levels: readonly GridLevel[], value: Decimal): GridLevel {
  return levels.reduce((best, l) =>
    l.price.minus(value).abs().lt(best.price.minus(value).abs()) ? l : best,
  );
}

/** Level eines Strikes: höchstens 30 % eines Grid-Schritts (mindestens 0,25) entfernt, sonst null. */
export function levelOfStrike(
  levels: readonly GridLevel[],
  step: Decimal,
  strike: Decimal,
): GridLevel | null {
  const l = nearest(levels, strike);
  const tolerance = Decimal.max("0.25", l.price.times(step).times("0.3"));
  return l.price.minus(strike).abs().lte(tolerance) ? l : null;
}

interface ShareLot {
  price: Decimal;
  shares: Decimal;
}
interface ShortPut {
  strike: Decimal;
  contracts: Decimal;
}

/** Kontrakte je Level aus Aktien und offenen Short Puts. */
function occupancy(
  levels: readonly GridLevel[],
  lots: readonly ShareLot[],
  puts: readonly ShortPut[],
) {
  const units = levels.map(() => ({ shares: ZERO, puts: ZERO }));
  for (const l of lots) {
    const u = units[nearest(levels, l.price).level];
    if (u) u.shares = u.shares.plus(l.shares);
  }
  for (const p of puts) {
    const u = units[nearest(levels, p.strike).level];
    if (u) u.puts = u.puts.plus(p.contracts);
  }
  return units.map((u) => ({ ...u, contracts: u.puts.plus(u.shares.div(SHARES_PER_CONTRACT)) }));
}

/** Nächstes Level: das tiefste besetzte, solange dort Kontrakte fehlen, sonst eines darunter. */
function nextLevel(units: readonly { contracts: Decimal }[], perLevel: number): number | null {
  const deepest = units.findLastIndex((u) => u.contracts.gt(0));
  if (deepest < 0) return 0;
  const next = units[deepest]?.contracts.lt(perLevel) ? deepest : deepest + 1;
  return next < units.length ? next : null;
}

interface OptionPosition {
  putCall: "P" | "C";
  strike: Decimal;
  expiry: string;
  quantity: Decimal;
}

/**
 * Short Puts ohne die kurze Seite eines Bear-Put-Spreads (Long Put mit höherem
 * Strike und gleichem Verfall): Die gehört zur Absicherung, nicht zum Grid.
 */
function gridPuts(options: Iterable<OptionPosition>): ShortPut[] {
  const all = [...options].filter((o) => o.putCall === "P");
  return all
    .filter(
      (o) =>
        o.quantity.lt(0) &&
        !all.some((h) => h.quantity.gt(0) && h.expiry === o.expiry && h.strike.gt(o.strike)),
    )
    .map((o) => ({ strike: o.strike, contracts: o.quantity.abs() }));
}

const sum = (values: Iterable<Decimal>) => [...values].reduce((a, b) => a.plus(b), ZERO);
const average = (lots: readonly ShareLot[]) => {
  const shares = sum(lots.map((l) => l.shares));
  return shares.gt(0) ? sum(lots.map((l) => l.price.times(l.shares))).div(shares) : null;
};

interface Event {
  date: IsoDate;
  dateTime: string;
  /** Verfall, Zuteilung und Ausübung zählen vor den Geschäften desselben Tages. */
  booking: boolean;
  instrument: Execution["instrument"];
  quantity: Decimal;
  /** Σ Menge × Kurs, für den Durchschnittskurs der Order. */
  value: Decimal;
  split: boolean;
}

function toEvents(executions: readonly Execution[], splits: readonly SplitInput[]): Event[] {
  const orders = new Map<string, Event>();
  for (const e of executions) {
    const booking = e.notes.some((n) => n === "A" || n === "Ep" || n === "Ex");
    const key = `${booking ? e.key : (e.orderId ?? e.key)}|${e.instrument.conid}|${e.tradeDate}`;
    const cur = orders.get(key);
    if (cur) {
      cur.quantity = cur.quantity.plus(e.quantity);
      cur.value = cur.value.plus(e.quantity.times(e.price));
    } else {
      orders.set(key, {
        date: e.tradeDate,
        dateTime: e.dateTime,
        booking,
        instrument: e.instrument,
        quantity: e.quantity,
        value: e.quantity.times(e.price),
        split: false,
      });
    }
  }
  const all = [
    ...orders.values(),
    ...splits.map((s) => ({
      date: s.date,
      dateTime: s.dateTime,
      booking: true,
      instrument: s.instrument,
      quantity: s.quantity,
      value: ZERO,
      split: true,
    })),
  ];
  return all.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(b.booking) - Number(a.booking) ||
      a.dateTime.localeCompare(b.dateTime),
  );
}

export interface GridHistory {
  findings: Finding[];
  /** Kalendertage seit dem Start des geltenden Plans mit weniger Long Puts als Kontrakten. */
  unhedgedDays: number;
  /** Letzter Kauf eines Long Puts. */
  lastHedge: IsoDate | null;
}

/** Spielt die Trades einer Position nach und meldet Abweichungen vom jeweils gültigen Plan. */
export function gridHistory(input: {
  executions: readonly Execution[];
  splits?: readonly SplitInput[];
  /** Zum Einstand übernommene Bestände der ersten Kampagne. */
  carriedIn?: readonly CampaignLeg[];
  grids: readonly GridPlan[];
  lotMethod?: LotMethod;
  today: IsoDate;
}): GridHistory {
  const { grids, today } = input;
  const plans = new Map(grids.map((g) => [g, gridPlan(g)]));
  const current = gridAt(grids, today);
  const findings: Finding[] = [];
  const options = new Map<string, OptionPosition>();
  let lots: ShareLot[] = [];
  let unhedgedDays = 0;
  let lastHedge: IsoDate | null = null;
  let lastDate: IsoDate | null = null;

  const move = (i: Execution["instrument"], quantity: Decimal) => {
    if (!i.putCall || !i.strike) return { before: ZERO, after: ZERO };
    const before = options.get(i.conid)?.quantity ?? ZERO;
    const after = before.plus(quantity);
    if (after.isZero()) options.delete(i.conid);
    else {
      options.set(i.conid, {
        putCall: i.putCall,
        strike: i.strike,
        expiry: i.expiry ?? "",
        quantity: after,
      });
    }
    return { before, after };
  };
  const held = () => sum(lots.map((l) => l.shares));
  const longPuts = () =>
    sum(
      [...options.values()]
        .filter((o) => o.putCall === "P" && o.quantity.gt(0))
        .map((o) => o.quantity),
    );
  const countUnhedged = (until: IsoDate) => {
    if (!lastDate || !current) return;
    const from = lastDate > current.startedOn ? lastDate : current.startedOn;
    if (until > from && held().div(SHARES_PER_CONTRACT).floor().gt(longPuts())) {
      unhedgedDays += daysBetween(from, until);
    }
  };

  for (const leg of input.carriedIn ?? []) {
    if (isOption(leg.instrument)) move(leg.instrument, leg.quantity);
    else if (leg.quantity.gt(0)) {
      lots.push({ price: leg.cost.div(leg.quantity), shares: leg.quantity });
    }
  }

  for (const e of toEvents(input.executions, input.splits ?? [])) {
    if (e.date > today) break;
    if (e.date !== lastDate) countUnhedged(e.date);
    lastDate = e.date;
    if (e.split) {
      const before = held();
      const factor = before.gt(0) ? before.plus(e.quantity).div(before) : null;
      if (factor?.gt(0)) {
        lots = lots.map((l) => ({ price: l.price.div(factor), shares: l.shares.times(factor) }));
      }
      if (gridAt(grids, e.date)) {
        findings.push({
          severity: "warning",
          text: "Aktiensplit: Der Plan rechnet noch mit den alten Kursen. Bitte ab diesem Tag einen neuen anlegen.",
          date: e.date,
        });
      }
      continue;
    }
    if (!isOption(e.instrument)) {
      if (e.quantity.gt(0)) lots.push({ price: e.value.div(e.quantity), shares: e.quantity });
      else lots = sell(lots, e.quantity.abs(), input.lotMethod ?? "fifo");
      continue;
    }
    const puts = gridPuts(options.values());
    const { before, after } = move(e.instrument, e.quantity);
    if (e.booking) continue;
    if (e.instrument.putCall === "P" && after.gt(0) && after.gt(before)) lastHedge = e.date;
    const opened = Decimal.max(after.neg(), 0).minus(Decimal.max(before.neg(), 0));
    const grid = gridAt(grids, e.date);
    const strike = e.instrument.strike;
    if (!opened.gt(0) || !strike || !grid) continue;
    const add = (severity: Severity, text: string) =>
      findings.push({ severity, text, date: e.date });
    if (e.instrument.putCall === "C") {
      checkCall({ options, lots, strike, opened, add });
    } else if (gridPuts(options.values()).some((p) => p.strike.eq(strike))) {
      checkPut({ grid, levels: plans.get(grid) ?? [], lots, puts, strike, opened, add });
    }
  }
  countUnhedged(today);
  return { findings, unhedgedDays, lastHedge };
}

function sell(lots: ShareLot[], shares: Decimal, method: LotMethod): ShareLot[] {
  const order = method === "lofo" ? [...lots].sort((a, b) => a.price.cmp(b.price)) : lots;
  let rest = shares;
  const out: ShareLot[] = [];
  for (const l of order) {
    const used = Decimal.min(rest, l.shares);
    rest = rest.minus(used);
    if (l.shares.gt(used)) out.push({ price: l.price, shares: l.shares.minus(used) });
  }
  return out;
}

type Add = (severity: Severity, text: string) => void;

function checkCall(c: {
  options: ReadonlyMap<string, OptionPosition>;
  lots: readonly ShareLot[];
  strike: Decimal;
  opened: Decimal;
  add: Add;
}) {
  const calls = sum(
    [...c.options.values()].filter((o) => o.putCall === "C").map((o) => o.quantity.neg()),
  );
  const shares = sum(c.lots.map((l) => l.shares));
  if (calls.times(SHARES_PER_CONTRACT).gt(shares)) {
    c.add(
      "critical",
      `Call ${price(c.strike)} verkauft: ${fmtNumber(calls, 0)} Short Call(s) bei ${fmtNumber(shares, 0)} Aktien, also nicht voll gedeckt.`,
    );
  }
  const breakeven = average(c.lots);
  if (breakeven && c.strike.lt(breakeven)) {
    c.add(
      "warning",
      `Call ${price(c.strike)} unter dem Breakeven ${price(breakeven)} verkauft: Bei Ausübung entsteht ein Verlust auf die Aktien.`,
    );
  }
}

function checkPut(c: {
  grid: GridPlan;
  levels: readonly GridLevel[];
  lots: readonly ShareLot[];
  /** Offene Short Puts vor dieser Order. */
  puts: readonly ShortPut[];
  strike: Decimal;
  opened: Decimal;
  add: Add;
}) {
  const strike = price(c.strike);
  const units = occupancy(c.levels, c.lots, c.puts);
  const next = nextLevel(units, c.grid.contractsPerLevel);
  const level = levelOfStrike(c.levels, c.grid.step, c.strike);
  const empty = units.every((u) => u.contracts.isZero());
  if (!level) {
    if (c.strike.gt(c.grid.initial) && empty) {
      c.add(
        "info",
        `Short Put ${strike} liegt über dem Startpreis ${price(c.grid.initial)}. Für einen Neustart einen neuen Plan anlegen.`,
      );
      return;
    }
    const n = nearest(c.levels, c.strike);
    c.add(
      "warning",
      `Short Put ${strike} liegt auf keinem Level (am nächsten: Level ${n.level} bei ${price(n.price)}).`,
    );
    return;
  }
  if (next === null) {
    c.add("warning", `Short Put ${strike} verkauft, obwohl alle Level besetzt sind.`);
    return;
  }
  const expected = `nächstes freies Level war ${next} bei ${price(c.levels[next]?.price ?? ZERO)}`;
  if (level.level > next) {
    c.add(
      "warning",
      `Level übersprungen: Short Put ${strike} gehört zu Level ${level.level}, ${expected}.`,
    );
  } else if (level.level < next) {
    c.add(
      "warning",
      `Preis-Cluster: Short Put ${strike} gehört zu Level ${level.level}, ${expected}.`,
    );
  } else {
    const total = (units[next]?.contracts ?? ZERO).plus(c.opened);
    if (total.gt(c.grid.contractsPerLevel)) {
      c.add(
        "warning",
        `Preis-Cluster: ${fmtNumber(total, 0)} Kontrakte auf Level ${next}, geplant sind ${c.grid.contractsPerLevel}.`,
      );
    }
  }
}

export interface GridRow extends GridLevel {
  shares: Decimal;
  shortPuts: Decimal;
  next: boolean;
}

export interface GridStatus {
  rows: GridRow[];
  next: GridRow | null;
  /** Gehaltene Kontrakte zu 100 Aktien. */
  contracts: Decimal;
  hedges: Decimal;
  breakeven: Decimal | null;
  /** Kapital bis zum letzten Level, das noch nicht in Aktien steckt. */
  remaining: Decimal;
  findings: Finding[];
}

/** Heutiger Stand einer Position gegen den geltenden Plan. */
export function gridStatus(input: {
  grid: GridPlan;
  /** Offene Kampagne der Strategie, falls vorhanden. */
  open: Pick<Campaign, "legs" | "stock"> | null;
  /** Offene Aktien-Lots der Position. */
  stockLots: readonly Pick<Lot, "quantity" | "cost">[];
  /** Kurs des Basiswerts; null, wenn unbekannt. */
  price: Decimal | null;
  history: Pick<GridHistory, "unhedgedDays" | "lastHedge">;
  today: IsoDate;
}): GridStatus {
  const { grid, open, today } = input;
  const levels = gridPlan(grid);
  const findings: Finding[] = [];
  const add: Add = (severity, text) => findings.push({ severity, text, date: null });

  const lots = open
    ? input.stockLots
        .filter((l) => l.quantity.gt(0))
        .map((l) => ({ price: l.cost.div(l.quantity), shares: l.quantity }))
    : [];
  const options: OptionPosition[] = (open?.legs ?? []).flatMap((l) =>
    isOption(l.instrument) && l.instrument.putCall && l.instrument.strike
      ? [
          {
            putCall: l.instrument.putCall,
            strike: l.instrument.strike,
            expiry: l.instrument.expiry ?? "",
            quantity: l.quantity,
          },
        ]
      : [],
  );
  const puts = gridPuts(options);
  const units = occupancy(levels, lots, puts);
  const nextIndex = nextLevel(units, grid.contractsPerLevel);
  const rows = levels.map((l, i) => ({
    ...l,
    shares: units[i]?.shares ?? ZERO,
    shortPuts: units[i]?.puts ?? ZERO,
    next: i === nextIndex,
  }));
  const next = nextIndex === null ? null : (rows[nextIndex] ?? null);

  const contracts = sum(lots.map((l) => l.shares))
    .div(SHARES_PER_CONTRACT)
    .floor();
  const longPuts = options.filter((o) => o.putCall === "P" && o.quantity.gt(0));
  const hedges = sum(longPuts.map((o) => o.quantity));
  const breakeven = average(lots);
  const deepest = Math.max(
    0,
    rows.findLastIndex((r) => r.shares.gt(0)),
  );
  const remaining = sum(
    rows
      .slice(deepest)
      .map((r) =>
        Decimal.max(
          0,
          new Decimal(grid.contractsPerLevel * SHARES_PER_CONTRACT).minus(r.shares),
        ).times(r.price),
      ),
  );

  if (!open) {
    add(
      "info",
      "Keine Aktien und keine Optionen offen: Neustart möglich, dafür einen neuen Plan mit aktuellem Startpreis anlegen.",
    );
  }
  if (contracts.gt(hedges)) {
    add(
      "critical",
      `Absicherung fehlt: ${fmtNumber(hedges, 0)} Long Put(s) für ${fmtNumber(contracts, 0)} Kontrakt(e) im Bestand.`,
    );
  } else if (contracts.isZero() && puts.length > 0 && hedges.isZero()) {
    add("warning", "Short Put offen, aber noch kein Long Put als Absicherung.");
  }
  for (const h of longPuts) {
    const dte = h.expiry ? daysBetween(today, h.expiry) : null;
    if (dte !== null && dte <= 14) {
      add(
        "warning",
        `Long Put ${price(h.strike)} verfällt ${dte > 0 ? `in ${dte} Tag(en)` : "heute"}: rollen, schließen oder verfallen lassen.`,
      );
    }
  }
  const { unhedgedDays, lastHedge } = input.history;
  if (contracts.gt(0) && hedges.gt(0) && lastHedge && daysBetween(lastHedge, today) > 31) {
    add("info", `Monatlicher Long Put fällig: letzter Kauf am ${fmtDate(lastHedge)}.`);
  }
  if (unhedgedDays > 0) {
    add(
      "warning",
      `Seit Beginn des Plans ${unhedgedDays} Tag(e) mit Aktien ohne ausreichende Absicherung.`,
    );
  }
  const calls = sum(
    options.filter((o) => o.putCall === "C" && o.quantity.lt(0)).map((o) => o.quantity.abs()),
  );
  if (contracts.gt(calls) && breakeven) {
    add(
      "info",
      `${fmtNumber(contracts.minus(calls), 0)} Kontrakt(e) ohne Covered Call. Strike ab dem Breakeven ${price(breakeven)}.`,
    );
  }
  if (input.price && open) priceHint(input.price, next, rows.at(-1) ?? null, add);
  return { rows, next, contracts, hedges, breakeven, remaining, findings };
}

function priceHint(current: Decimal, next: GridRow | null, last: GridRow | null, add: Add) {
  if (last && current.lt(last.price)) {
    add("warning", `Kurs ${price(current)} liegt unter dem letzten Level (${price(last.price)}).`);
    return;
  }
  // Level 0 ist der Start, kein Nachkauf.
  if (!next || next.level === 0) return;
  const away = current.div(next.price).minus(1);
  if (away.gt("0.01")) return;
  const at = `Level ${next.level} (${price(next.price)})`;
  if (away.gt("0.003")) add("info", `Kurs ${price(current)} nähert sich ${at}.`);
  else if (away.gte("-0.015")) add("info", `Kurs ${price(current)} hat ${at} erreicht.`);
  else
    add(
      "warning",
      `Kurs ${price(current)} liegt deutlich unter ${at}, dort ist noch nichts eröffnet.`,
    );
}
