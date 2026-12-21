import Link from "next/link";
import type { ReactNode } from "react";
import { type SortDir, type SortState, sortParam } from "@/lib/sorting";
import { th } from "./ui";

/**
 * Spaltenkopf, der per Klick sortiert (Link mit neuem `sort`-Parameter, geht
 * ohne JavaScript). Ein zweiter Klick kehrt die Richtung um. `hint` erklärt
 * die Spalte als Tooltip.
 */
export function SortTh({
  label,
  column,
  sort,
  params,
  param = "sort",
  first = "asc",
  align = "left",
  hint,
  className = "",
}: {
  label: ReactNode;
  column: string;
  sort: SortState;
  /** Aktuelle Suchparameter der Seite (Filter, Zeitraum …). */
  params: Record<string, string | undefined>;
  param?: string;
  /** Richtung beim ersten Klick: Texte aufsteigend, Beträge meist absteigend. */
  first?: SortDir;
  align?: "left" | "right" | "center";
  hint?: string;
  className?: string;
}) {
  const active = sort.key === column;
  const next: SortState = {
    key: column,
    dir: active ? (sort.dir === "asc" ? "desc" : "asc") : first,
  };
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v && k !== "page") sp.set(k, v);
  sp.set(param, sortParam(next));
  const alignCls = align === "right" ? "text-right" : align === "center" ? "text-center" : "";
  return (
    <th
      className={`${th} ${alignCls} ${className}`}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
    >
      <Link
        href={`?${sp.toString()}`}
        scroll={false}
        title={hint ? `${hint}\n(Klick sortiert)` : "Klick sortiert"}
        className={`group inline-flex items-baseline gap-0.5 hover:text-ink ${active ? "text-ink" : ""} ${hint ? "cursor-help underline decoration-muted/50 decoration-dotted underline-offset-2" : ""}`}
        data-testid={`sort-${column}`}
      >
        <span>{label}</span>
        <span aria-hidden className={active ? "" : "opacity-0 group-hover:opacity-50"}>
          {active && sort.dir === "desc" ? "↓" : "↑"}
        </span>
      </Link>
    </th>
  );
}

/** Spaltenkopf ohne Sortierung, optional mit Erklärung. */
export function HintTh({
  label,
  hint,
  align = "left",
  className = "",
}: {
  label: ReactNode;
  hint?: string;
  align?: "left" | "right" | "center";
  className?: string;
}) {
  const alignCls = align === "right" ? "text-right" : align === "center" ? "text-center" : "";
  return (
    <th className={`${th} ${alignCls} ${className}`}>
      {hint ? (
        <span
          title={hint}
          className="cursor-help underline decoration-muted/50 decoration-dotted underline-offset-2"
        >
          {label}
        </span>
      ) : (
        label
      )}
    </th>
  );
}
