"use client";

import { useEffect, useState, useTransition } from "react";
import { assignStrategy } from "@/app/(app)/strategien/actions";

interface Target {
  ibkrAccountId: string;
  underlyingKey: string;
  symbol: string;
}

const field = "rounded border bg-bg px-2 py-0.5 text-xs disabled:opacity-50";

function useAssign() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const save = (input: Parameters<typeof assignStrategy>[0], undo: () => void) =>
    start(async () => {
      let message: string | null = null;
      try {
        const r = await assignStrategy(input);
        if (!r.ok) message = r.error ?? "Speichern fehlgeschlagen.";
      } catch {
        message = "Speichern fehlgeschlagen.";
      }
      if (message) undo();
      setError(message);
    });
  const mark = error ? (
    <span role="alert" className="ml-1 text-loss" title={error}>
      ⚠
    </span>
  ) : null;
  return { pending, save, mark };
}

/** Strategie eines Basiswerts in einem Depot; speichert sofort. */
export function StrategyPicker({
  target,
  strategies,
  initial,
  since,
}: {
  target: Target;
  strategies: { id: string; name: string }[];
  initial: string | null;
  /** Neuer Beginn beim Zuordnen; ohne Angabe bleibt der gespeicherte. */
  since?: string;
}) {
  const [value, setValue] = useState(initial ?? "");
  const { pending, save, mark } = useAssign();
  useEffect(() => setValue(initial ?? ""), [initial]);
  return (
    <span className="whitespace-nowrap">
      <select
        aria-label={`Strategie für ${target.symbol}`}
        value={value}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          const previous = value;
          setValue(next);
          save({ ...target, strategyId: next || null, since }, () => setValue(previous));
        }}
        className={`${field} max-w-40 ${value ? "border-border-strong font-semibold" : "border-transparent text-muted hover:border-border-strong"}`}
        data-testid="strategy-picker"
      >
        <option value="">k.A.</option>
        {strategies.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {mark}
    </span>
  );
}

/** "gilt ab": nur Kampagnen, die ab diesem Tag begannen; leer = alle. */
export function SinceField({
  target,
  strategyId,
  initial,
}: {
  target: Target;
  strategyId: string;
  initial: string | null;
}) {
  const [value, setValue] = useState(initial ?? "");
  const { pending, save, mark } = useAssign();
  useEffect(() => setValue(initial ?? ""), [initial]);
  return (
    <span className="whitespace-nowrap">
      <input
        type="date"
        aria-label={`${target.symbol} gilt ab`}
        value={value}
        disabled={pending}
        onChange={(e) => setValue(e.target.value)}
        onBlur={(e) => {
          if (!e.target.validity.valid || value === (initial ?? "")) return;
          save({ ...target, strategyId, since: value || null }, () => setValue(initial ?? ""));
        }}
        className={`${field} border-border-strong`}
      />
      {mark}
    </span>
  );
}

/** Basiswert der Strategie zuordnen: Auswahl aus allen gehandelten Basiswerten der Ansicht. */
export function AssignForm({
  strategyId,
  options,
}: {
  strategyId: string;
  options: (Target & { label: string })[];
}) {
  const [value, setValue] = useState("");
  const { pending, save, mark } = useAssign();
  const key = (o: Target) => `${o.ibkrAccountId}|${o.underlyingKey}`;
  const chosen = options.find((o) => key(o) === value);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs print:hidden">
      <select
        aria-label="Basiswert zuordnen"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className={`${field} max-w-72 border-border-strong py-1.5`}
      >
        <option value="">Basiswert wählen …</option>
        {options.map((o) => (
          <option key={key(o)} value={key(o)}>
            {o.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!chosen || pending}
        onClick={() => {
          if (!chosen) return;
          const { ibkrAccountId, underlyingKey, symbol } = chosen;
          setValue("");
          save({ ibkrAccountId, underlyingKey, symbol, strategyId }, () => setValue(key(chosen)));
        }}
        className="rounded border border-border-strong px-3 py-1.5 hover:border-gold disabled:opacity-50"
      >
        Zuordnen
      </button>
      {mark}
    </div>
  );
}
