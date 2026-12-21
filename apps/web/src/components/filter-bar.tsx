"use client";

import { useRef } from "react";

export interface FilterSelect {
  name: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
}

/**
 * Suche und Filter als GET-Formular: Auswahlfelder schicken das Formular
 * sofort ab, ohne JavaScript über Enter im Suchfeld.
 */
export function FilterBar({
  q,
  selects = [],
  hidden = {},
}: {
  q: string;
  selects?: FilterSelect[];
  hidden?: Record<string, string | undefined>;
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <search className="print:hidden">
      <form ref={form} method="get" className="flex flex-wrap items-center gap-2">
        {Object.entries(hidden).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        {selects.map((s) => (
          <select
            key={s.name}
            name={s.name}
            aria-label={`Filter ${s.label}`}
            defaultValue={s.value}
            onChange={() => form.current?.requestSubmit()}
            className={`max-w-48 rounded border bg-bg px-2 py-1.5 text-xs ${
              s.value ? "border-gold" : "border-border-strong"
            }`}
          >
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ))}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Suche"
          aria-label="Suche"
          className="w-40 rounded border sm:w-56 border-border-strong bg-bg px-3 py-1.5 text-xs"
        />
      </form>
    </search>
  );
}
