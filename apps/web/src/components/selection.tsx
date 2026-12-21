"use client";

import { Decimal } from "@vtj/core";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { QuantityPill } from "./ui";

/**
 * Zeilen ankreuzen und die Summenzeile auf die Auswahl beschränken, wie in
 * der Vorlage ("Summe, 2 gewählt"). Der Server liefert je Zeile die Werte der
 * Summenspalten (bereits in Anzeigewährung) als Zeichenketten; ohne Auswahl
 * zeigt die Summenzeile die vom Server gerechnete Gesamtsumme.
 */

export type RowValues = Record<string, string | null>;

interface Ctx {
  selected: ReadonlySet<string>;
  toggle: (id: string) => void;
  setAll: (on: boolean) => void;
  values: Record<string, RowValues>;
}

const SelectionContext = createContext<Ctx | null>(null);

function useSelection(): Ctx {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error("Auswahl außerhalb von SelectionProvider");
  return ctx;
}

export function SelectionProvider({
  values,
  children,
}: {
  values: Record<string, RowValues>;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const setAll = useCallback(
    (on: boolean) => setSelected(on ? new Set(Object.keys(values)) : new Set()),
    [values],
  );
  // Zeilen, die nach Filtern oder Seitenwechsel fehlen, zählen nicht mehr.
  const visible = useMemo(
    () => new Set([...selected].filter((id) => Object.hasOwn(values, id))),
    [selected, values],
  );
  return (
    <SelectionContext.Provider value={{ selected: visible, toggle, setAll, values }}>
      {children}
    </SelectionContext.Provider>
  );
}

const box = "h-3.5 w-3.5 cursor-pointer accent-[var(--color-gold)] align-middle print:hidden";

/** Kästchen einer Zeile. */
export function RowSelect({ id, label }: { id: string; label: string }) {
  const { selected, toggle } = useSelection();
  return (
    <input
      type="checkbox"
      className={box}
      checked={selected.has(id)}
      onChange={() => toggle(id)}
      aria-label={`${label} auswählen`}
      data-row-select
    />
  );
}

/** Kästchen im Kopf: alle bzw. keine Zeile. */
export function SelectAll() {
  const { selected, setAll, values } = useSelection();
  const total = Object.keys(values).length;
  const all = total > 0 && selected.size === total;
  return (
    <input
      type="checkbox"
      className={box}
      checked={all}
      ref={(el) => {
        if (el) el.indeterminate = selected.size > 0 && !all;
      }}
      onChange={() => setAll(!all)}
      aria-label="Alle Zeilen auswählen"
    />
  );
}

/** "Summe" bzw. "Summe, n gewählt" mit Knopf zum Aufheben der Auswahl. */
export function SelectionLabel() {
  const { selected, setAll } = useSelection();
  if (selected.size === 0) return <>Summe</>;
  return (
    <span className="inline-flex flex-col leading-tight">
      <span>Summe</span>
      <button
        type="button"
        onClick={() => setAll(false)}
        className="whitespace-nowrap text-left text-[10px] font-normal text-gold-text hover:text-gold"
        title="Auswahl aufheben"
        data-testid="selection-count"
      >
        {selected.size} gewählt ×
      </button>
    </span>
  );
}

export type SumFormat =
  | { kind: "money"; currency: string; digits?: number; converted?: boolean }
  | { kind: "count" }
  | { kind: "quantity"; putCall: "P" | "C" | null }
  | { kind: "mood" }
  /** Ohne Summe für eine Auswahl: bei Auswahl leer. */
  | { kind: "hidden" };

/**
 * Summe einer Spalte über die gewählten Zeilen; ohne Auswahl `children`
 * (die Gesamtsumme vom Server).
 */
export function SelectedSum({
  column,
  format,
  children,
}: {
  column: string;
  format: SumFormat;
  children?: ReactNode;
}) {
  const { selected, values } = useSelection();
  if (selected.size === 0) return <>{children}</>;
  let sum = new Decimal(0);
  let n = 0;
  for (const id of selected) {
    const v = values[id]?.[column];
    if (v == null || v === "") continue;
    sum = sum.plus(v);
    n++;
  }
  switch (format.kind) {
    case "hidden":
      return null;
    case "count":
      return <>{fmtNumber(sum, 0)}</>;
    case "quantity":
      return sum.isZero() ? null : <QuantityPill quantity={sum} putCall={format.putCall} />;
    case "mood":
      return <>{n > 0 ? `Ø ${fmtNumber(sum.div(n), 1)}` : "k.A."}</>;
    case "money":
      return (
        <span className={`amount whitespace-nowrap ${sum.isNegative() ? "text-loss" : ""}`}>
          {fmtMoney(sum, format.currency, format.digits ?? 2)}
          {format.converted ? (
            <span className="ml-0.5 text-[0.7em] text-muted" title="umgerechnet in Anzeigewährung">
              ⚡
            </span>
          ) : null}
        </span>
      );
  }
}
