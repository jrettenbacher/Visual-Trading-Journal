"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { refreshView, selectCurrency, selectView } from "./view-actions";

interface Option {
  key: string;
  label: string;
}

/** Depot-Umschalter, Anzeigewährung und Aktualisieren in der Kopfzeile. */
export function ViewSwitcher({
  options,
  current,
  currency,
}: {
  options: Option[];
  current: string | null;
  currency: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      await fn();
      router.refresh();
    });
  return (
    <div className="flex items-center gap-3">
      <select
        aria-label="Depot"
        disabled={options.length === 0 || pending}
        value={current ?? ""}
        onChange={(e) => run(() => selectView(e.target.value))}
        className="max-w-56 rounded bg-transparent font-display font-semibold text-ink disabled:text-muted"
      >
        {options.length === 0 ? (
          <option value="">Kein Depot verbunden</option>
        ) : (
          options.map((o) => (
            <option key={o.key} value={o.key} className="bg-nav">
              {o.label}
            </option>
          ))
        )}
      </select>
      <select
        aria-label="Anzeigewährung"
        disabled={!current || pending}
        value={currency}
        onChange={(e) => run(() => selectCurrency(e.target.value))}
        className="rounded bg-transparent font-display font-semibold text-ink disabled:text-muted"
      >
        <option value="EUR" className="bg-nav">
          EUR
        </option>
        <option value="USD" className="bg-nav">
          USD
        </option>
      </select>
      <button
        type="button"
        disabled={!current || pending}
        title={notice ?? "Aktualisieren: Import bei IBKR anstoßen"}
        aria-label="Aktualisieren"
        onClick={() =>
          start(async () => {
            setNotice(await refreshView());
          })
        }
        className={`text-base text-muted hover:text-ink disabled:opacity-50 print:hidden ${pending ? "animate-spin" : ""}`}
      >
        ↻
      </button>
      {notice ? (
        <span role="status" className="text-[11px] text-muted">
          {notice}
        </span>
      ) : null}
    </div>
  );
}
