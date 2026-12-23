import {
  analyze,
  type Campaign,
  type CoreInput,
  Decimal,
  type Execution,
  type InstrumentRef,
} from "@vtj/core";
import { describe, expect, it } from "vitest";
import { type GridPlan, gridHistory, gridStatus } from "./grid-check";

const d = (v: string | number) => new Decimal(v);
const TODAY = "2025-03-01";
const STOCK = {
  conid: "1",
  assetCategory: "STK",
  symbol: "XYZ",
  currency: "USD",
  multiplier: d(1),
  strike: null,
  expiry: null,
  putCall: null,
  underlyingConid: null,
  underlyingSymbol: null,
} as InstrumentRef;
const opt = (putCall: "P" | "C", strike: number, expiry: string): InstrumentRef => ({
  ...STOCK,
  conid: `${putCall}${strike}${expiry}`,
  assetCategory: "OPT",
  multiplier: d(100),
  strike: d(strike),
  expiry,
  putCall,
  underlyingConid: "1",
  underlyingSymbol: "XYZ",
});

let seq = 0;
function ex(
  instrument: InstrumentRef,
  date: string,
  quantity: number,
  price: number,
  extra: Partial<Execution> = {},
): Execution {
  seq += 1;
  const proceeds = d(quantity).neg().times(price).times(instrument.multiplier);
  const booking = (extra.notes?.length ?? 0) > 0;
  return {
    key: `k${seq}`,
    accountId: "U1",
    orderId: booking ? null : `o${seq}`,
    instrument,
    dateTime: `${date}T${booking ? "16:20:00" : "10:00:00"}`,
    tradeDate: date,
    quantity: d(quantity),
    price: d(price),
    proceeds,
    commission: d(0),
    taxes: d(0),
    netCash: proceeds,
    fxRateToBase: d(1),
    openClose: null,
    notes: [],
    transactionType: null,
    ibkrRealized: null,
    ...extra,
  };
}
/** Zuteilung eines Short Puts: Option auf null, Aktien zum Strike. */
const assign = (i: InstrumentRef, date: string) => [
  ex(i, date, 1, 0, { notes: ["A"] }),
  ex(STOCK, date, 100, Number(i.strike), { notes: ["A"] }),
];

// Level: 100 / 90 / 81 / 72,90
const plan = (extra: Partial<GridPlan> = {}): GridPlan => ({
  startedOn: "2025-01-01",
  initial: d(100),
  step: d("0.1"),
  levels: 3,
  contractsPerLevel: 1,
  note: null,
  ...extra,
});
const check = (executions: Execution[], grids = [plan()]) =>
  gridHistory({ executions, grids, today: TODAY });
const texts = (executions: Execution[], grids?: GridPlan[]) =>
  check(executions, grids).findings.map((f) => f.text);

const P100 = opt("P", 100, "2025-01-10");
const P90 = opt("P", 90, "2025-01-17");

describe("Regelprüfung mit Grid-Plan", () => {
  it("meldet nichts, wenn Level der Reihe nach besetzt werden", () => {
    expect(
      texts([
        ex(P100, "2025-01-03", -1, 2),
        ...assign(P100, "2025-01-10"),
        // Am Tag der Zuteilung verkauft, zeitlich vor der Buchung
        ex(P90, "2025-01-10", -1, 2),
        ...assign(P90, "2025-01-17"),
        ex(opt("C", 95, "2025-01-24"), "2025-01-17", -2, 1),
      ]),
    ).toEqual([]);
  });

  it("lässt ein Level nach wertlosem Verfall wieder zu, auch am Verfallstag", () => {
    expect(
      texts([
        ex(P100, "2025-01-03", -1, 2),
        ex(P100, "2025-01-10", 1, 0, { notes: ["Ep"] }),
        ex(opt("P", 100, "2025-01-17"), "2025-01-10", -1, 2),
      ]),
    ).toEqual([]);
  });

  it("erkennt übersprungene Level, Preis-Cluster und Strikes neben dem Grid", () => {
    const start = [ex(P100, "2025-01-03", -1, 2), ...assign(P100, "2025-01-10")];
    expect(texts([...start, ex(opt("P", 81, "2025-01-17"), "2025-01-10", -1, 1)])[0]).toMatch(
      /^Level übersprungen: Short Put 81,00 gehört zu Level 2, nächstes freies Level war 1 bei 90,00/,
    );
    expect(texts([...start, ex(opt("P", 99, "2025-01-17"), "2025-01-10", -1, 1)])[0]).toMatch(
      /^Preis-Cluster: Short Put 99,00 gehört zu Level 0/,
    );
    expect(texts([...start, ex(opt("P", 95, "2025-01-17"), "2025-01-10", -1, 1)])[0]).toMatch(
      /liegt auf keinem Level/,
    );
    expect(texts([ex(P100, "2025-01-03", -2, 2)])[0]).toMatch(/2 Kontrakte auf Level 0, geplant/);
  });

  it("fasst Teilausführungen einer Order zusammen", () => {
    const part = { orderId: "gleich" };
    expect(
      texts(
        [ex(P100, "2025-01-03", -1, 2, part), ex(P100, "2025-01-03", -1, 2, part)],
        [plan({ contractsPerLevel: 2 })],
      ),
    ).toEqual([]);
  });

  it("prüft Covered Calls auf Deckung und Breakeven", () => {
    const start = [ex(P100, "2025-01-03", -1, 2), ...assign(P100, "2025-01-10")];
    const found = texts([...start, ex(opt("C", 95, "2025-01-17"), "2025-01-13", -2, 1)]);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/2 Short Call\(s\) bei 100 Aktien/);
    expect(found[1]).toMatch(/Call 95,00 unter dem Breakeven 100,00/);
  });

  it("prüft gegen den Plan, der am Handelstag galt", () => {
    const trades = [
      ex(P100, "2025-01-03", -1, 2),
      ex(P100, "2025-01-10", 1, 0, { notes: ["Ep"] }),
      ex(opt("P", 120, "2025-02-14"), "2025-02-07", -1, 2),
    ];
    expect(texts(trades)[0]).toMatch(/über dem Startpreis/);
    expect(texts(trades, [plan(), plan({ startedOn: "2025-02-01", initial: d(120) })])).toEqual([]);
    expect(texts(trades, [plan({ startedOn: "2025-02-20" })])).toEqual([]);
  });

  it("zählt die kurze Seite eines Bear-Put-Spreads nicht zum Grid", () => {
    expect(
      texts([
        ex(opt("P", 95, "2025-04-17"), "2025-01-03", 1, 3),
        ex(opt("P", 86, "2025-04-17"), "2025-01-06", -1, 1),
      ]),
    ).toEqual([]);
  });

  it("zählt Tage mit Aktien ohne ausreichende Long Puts", () => {
    const h = check([
      ex(P100, "2025-01-03", -1, 2),
      ...assign(P100, "2025-01-10"),
      ex(opt("P", 80, "2025-04-17"), "2025-01-20", 1, 2),
    ]);
    expect(h.unhedgedDays).toBe(10);
    expect(h.lastHedge).toBe("2025-01-20");
  });

  it("rechnet Lots nach einem Aktiensplit um", () => {
    const h = gridHistory({
      executions: [
        ex(P100, "2025-01-03", -1, 2),
        ...assign(P100, "2025-01-10"),
        ex(opt("C", 50, "2025-02-14"), "2025-02-05", -2, 1),
      ],
      splits: [
        {
          key: "s",
          accountId: "U1",
          instrument: STOCK,
          dateTime: "2025-02-03T20:25:00",
          date: "2025-02-03",
          quantity: d(100),
          actionId: null,
          description: null,
        },
      ],
      grids: [plan()],
      today: TODAY,
    });
    expect(h.findings.map((f) => f.text)).toEqual([expect.stringMatching(/^Aktiensplit/)]);
  });
});

describe("Stand gegen den Grid-Plan", () => {
  const status = (executions: Execution[], price: number | null = null) => {
    const a = analyze({
      accounts: [{ accountId: "U1", baseCurrency: "USD" }],
      executions,
      positionTransfers: [],
      cashTransactions: [],
      cashTransfers: [],
      navs: [],
      fxRates: [],
      openPositions: [],
      warnings: [],
    } satisfies CoreInput);
    return gridStatus({
      grid: plan(),
      open: a.campaigns.find((c: Campaign) => c.status === "open") ?? null,
      stockLots: a.fifo.openLots.filter((l) => l.instrument.conid === "1"),
      price: price === null ? null : d(price),
      history: check(executions),
      today: TODAY,
    });
  };
  const held = [
    ex(P100, "2025-01-03", -1, 2),
    ...assign(P100, "2025-01-10"),
    ex(P90, "2025-01-10", -1, 2),
    ...assign(P90, "2025-01-17"),
  ];

  it("zeigt besetzte Level, Breakeven, nächstes Level und fehlende Absicherung", () => {
    const s = status(held, 81.5);
    expect(s.rows.map((r) => r.shares.toString())).toEqual(["100", "100", "0", "0"]);
    expect([s.breakeven?.toString(), s.next?.level]).toEqual(["95", 2]);
    // Level 2 und 3: 8.100 + 7.290
    expect(s.remaining.toString()).toBe("15390");
    const all = s.findings.map((f) => `${f.severity} ${f.text}`).join("\n");
    expect(all).toMatch(/critical Absicherung fehlt: 0 Long Put\(s\) für 2 Kontrakt/);
    expect(all).toMatch(/2 Kontrakt\(e\) ohne Covered Call. Strike ab dem Breakeven 95,00/);
    expect(all).toMatch(/Kurs 81,50 nähert sich Level 2/);
  });

  it("meldet erreichte, unterschrittene Level und den Kurs unter dem Grid", () => {
    const text = (price: number) =>
      status(held, price)
        .findings.map((f) => f.text)
        .join("\n");
    expect(text(85)).not.toMatch(/Kurs/);
    expect(text(81)).toMatch(/hat Level 2 \(81,00\) erreicht/);
    expect(text(78)).toMatch(/deutlich unter Level 2/);
    expect(text(70)).toMatch(/unter dem letzten Level \(72,90\)/);
  });

  it("erinnert an ablaufende und fällige Long Puts", () => {
    const text = (expiry: string) =>
      status([...held, ex(opt("P", 80, expiry), "2025-01-17", 2, 2)])
        .findings.map((f) => f.text)
        .join("\n");
    expect(text("2025-03-10")).toMatch(/Long Put 80,00 verfällt in 9 Tag/);
    expect(text("2025-04-17")).toMatch(/Monatlicher Long Put fällig: letzter Kauf am 17\.01\.2025/);
    expect(text("2025-04-17")).not.toMatch(/Absicherung fehlt/);
  });

  it("schlägt nach dem Ende aller Positionen einen neuen Plan vor", () => {
    const s = status([
      ex(P100, "2025-01-03", -1, 2),
      ex(P100, "2025-01-10", 1, 0, { notes: ["Ep"] }),
    ]);
    expect(s.next?.level).toBe(0);
    expect(s.findings.map((f) => f.text)).toEqual([expect.stringMatching(/Neustart möglich/)]);
  });
});
