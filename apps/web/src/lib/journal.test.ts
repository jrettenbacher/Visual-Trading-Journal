import { Decimal } from "@vtj/core";
import { describe, expect, it } from "vitest";
import {
  accountOfRefKey,
  cashRefKey,
  choiceOptions,
  cleanComment,
  cleanText,
  csvNumber,
  MOODS,
  matchesChoice,
  matchesMood,
  orderRefKey,
  parseMood,
  toCsv,
  UNASSIGNED,
} from "./journal";

describe("Stimmung", () => {
  it("hat zehn Stufen mit je eigenem Smiley", () => {
    expect(MOODS.map((m) => m.value)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(new Set(MOODS.map((m) => m.emoji)).size).toBe(10);
  });

  it("nimmt nur 1–10 an, sonst k.A.", () => {
    expect(parseMood(7)).toBe(7);
    expect(parseMood("10")).toBe(10);
    expect(parseMood(0)).toBeNull();
    expect(parseMood(11)).toBeNull();
    expect(parseMood(5.5)).toBeNull();
    expect(parseMood(null)).toBeNull();
    expect(parseMood("")).toBeNull();
  });

  it("filtert nach Wert, Bereich und k.A.", () => {
    expect(matchesMood("", null)).toBe(true);
    expect(matchesMood("ka", null)).toBe(true);
    expect(matchesMood("ka", 3)).toBe(false);
    expect(matchesMood("8-10", 9)).toBe(true);
    expect(matchesMood("8-10", 7)).toBe(false);
    expect(matchesMood("1-4", null)).toBe(false);
    expect(matchesMood("5", 5)).toBe(true);
    expect(matchesMood("5", 6)).toBe(false);
    expect(matchesMood("unsinn", 5)).toBe(false);
  });
});

describe("Eingaben", () => {
  it("bereinigt Freitext und begrenzt die Länge", () => {
    expect(cleanText("  Informations   technologie ", 80)).toBe("Informations technologie");
    expect(cleanText("   ", 80)).toBeNull();
    expect(cleanText(42, 80)).toBeNull();
    expect(cleanText("abcdef", 3)).toBe("abc");
  });

  it("behält Zeilenumbrüche im Kommentar", () => {
    expect(cleanComment("  Zeile 1\r\nZeile 2  ")).toBe("Zeile 1\nZeile 2");
    expect(cleanComment("\n ")).toBeNull();
    expect(cleanComment("x".repeat(3000))?.length).toBe(2000);
  });

  it("bildet Schlüssel mit IBKR-Konto vorn", () => {
    expect(orderRefKey({ accountId: "U1", key: "U1|9001|265598" })).toBe("U1|9001|265598");
    expect(orderRefKey({ accountId: "U1", key: "123456789" })).toBe("U1|123456789");
    expect(cashRefKey("U2", "tx-7")).toBe("U2|tx-7");
    expect(accountOfRefKey("U2|tx-7")).toBe("U2");
    expect(accountOfRefKey("ohne")).toBeNull();
  });
});

describe("Risikoklasse und Branche", () => {
  it("filtert nicht zugeordnete und ohne Groß-/Kleinschreibung", () => {
    expect(matchesChoice("", null)).toBe(true);
    expect(matchesChoice(UNASSIGNED, null)).toBe(true);
    expect(matchesChoice(UNASSIGNED, "A")).toBe(false);
    expect(matchesChoice("index", "Index")).toBe(true);
    expect(matchesChoice("A", "B")).toBe(false);
  });

  it("vereint Vorschläge und eigene Werte ohne Dubletten", () => {
    expect(choiceOptions(["B", "A"], ["a", "Spekulativ", null])).toEqual(["A", "B", "Spekulativ"]);
  });
});

describe("CSV", () => {
  it("schreibt Excel-taugliches CSV mit BOM, Semikolon und Quoting", () => {
    const csv = toCsv(
      ["Symbol", "Betrag", "Kommentar"],
      [
        ["NVDA", csvNumber(new Decimal("-1234.5")), 'Zeile 1\nmit "Zitat"; Semikolon'],
        ["=HACK()", null, undefined],
      ],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toBe(
      '\uFEFFSymbol;Betrag;Kommentar\r\nNVDA;-1234,5;"Zeile 1\nmit ""Zitat""; Semikolon"\r\n\'=HACK();;\r\n',
    );
  });

  it("lässt Dezimalzahlen ungerundet", () => {
    expect(csvNumber(new Decimal("0.123456789"))).toBe("0,123456789");
    expect(csvNumber(null)).toBe("");
  });
});
