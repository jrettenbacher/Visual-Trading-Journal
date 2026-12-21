"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { setCampaignStart } from "@/app/(app)/journal-actions";

/**
 * Zeilenmenü der Detailseite: "Hier neue Position beginnen" teilt die
 * Kampagne vor dieser Order; bei einer manuell begonnenen Kampagne hebt der
 * Eintrag die Trennung wieder auf.
 */
export function CampaignStartMenu({
  ibkrAccountId,
  executionKey,
  active,
}: {
  ibkrAccountId: string;
  executionKey: string;
  active: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = () => {
    setOpen(false);
    startTransition(async () => {
      try {
        const r = await setCampaignStart({ ibkrAccountId, executionKey, start: !active });
        setError(r.ok ? null : (r.error ?? "Speichern fehlgeschlagen."));
      } catch {
        setError("Speichern fehlgeschlagen.");
      }
    });
  };

  return (
    <div ref={ref} className="relative inline-block print:hidden">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Aktionen zur Order"
        disabled={pending}
        onClick={() => setOpen((o) => !o)}
        className="rounded px-1.5 text-base leading-none text-muted hover:bg-raised hover:text-ink disabled:opacity-50"
        data-testid="order-menu"
      >
        {pending ? "…" : "⋮"}
      </button>
      {error ? (
        <span role="alert" className="ml-1 text-loss" title={error}>
          ⚠
        </span>
      ) : null}
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1 w-64 rounded border border-border-strong bg-panel py-1 text-left text-xs shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={run}
            className="block w-full px-3 py-2 text-left hover:bg-raised"
            data-testid={active ? "campaign-join" : "campaign-start"}
          >
            {active
              ? "Trennung aufheben (mit vorheriger Position zusammenführen)"
              : "Hier neue Position beginnen"}
            <span className="mt-0.5 block text-[10px] text-muted">
              {active
                ? "Die Trades zählen wieder zur vorherigen Kampagne."
                : "Offene Bestände wandern zum Einstand in die neue Kampagne; effektiver Einstiegspreis und Σ Cashflow beginnen neu."}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
