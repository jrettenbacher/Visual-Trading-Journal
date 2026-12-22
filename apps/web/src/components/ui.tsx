import type { Decimal, OptionKind } from "@vtj/core";
import Link from "next/link";
import type { ReactNode } from "react";
import { fmtMoney, fmtNumber, fmtPercent, toneOf } from "@/lib/format";
import type { IndexLevel } from "@/lib/index-level";

const TONE_CLASS = { gain: "text-gain", loss: "text-loss", neutral: "" } as const;

/** Betrag, negativ rot. `converted` markiert umgerechnete Summen (⚡ wie in der Vorlage). */
export function Amount({
  value,
  currency,
  digits = 2,
  colored = true,
  converted = false,
  dash = false,
}: {
  value: Decimal | null | undefined;
  currency: string;
  digits?: number;
  colored?: boolean;
  converted?: boolean;
  /** Null-Werte als "-" anzeigen. */
  dash?: boolean;
}) {
  if (value == null || (dash && value.isZero())) return <span className="text-muted">-</span>;
  const tone = colored && value.isNegative() ? "text-loss" : "";
  return (
    <span className={`amount whitespace-nowrap ${tone}`}>
      {fmtMoney(value, currency, digits)}
      {converted ? (
        <span className="ml-0.5 text-[0.7em] text-muted" title="umgerechnet in Anzeigewährung">
          ⚡
        </span>
      ) : null}
    </span>
  );
}

/** Genäherter Indexstand mit "≈" und Erklärung im Tooltip. */
export function EstimatedLevel({ level }: { level: IndexLevel }) {
  return (
    <span
      className="cursor-help whitespace-nowrap text-muted"
      title={level.hint}
      data-testid="index-level"
    >
      ≈ {fmtMoney(level.value, level.currency)}
    </span>
  );
}

/** Prozent mit Pfeil, grün bzw. rot. */
export function Pct({ value, digits = 2 }: { value: Decimal | null | undefined; digits?: number }) {
  if (value == null) return <span className="text-muted">-</span>;
  const tone = toneOf(value);
  const arrow = tone === "gain" ? "▲ " : tone === "loss" ? "▼ " : "";
  return (
    <span className={`whitespace-nowrap ${TONE_CLASS[tone]}`}>
      {arrow}
      {fmtPercent(value, digits)}
    </span>
  );
}

/** "Betrag / Prozent" wie in der KPI-Leiste. */
export function Change({
  amount,
  pct,
  currency,
  digits = 0,
}: {
  amount: Decimal | null | undefined;
  pct: Decimal | null | undefined;
  currency: string;
  digits?: number;
}) {
  const tone = toneOf(amount ?? null);
  return (
    <span className="whitespace-nowrap">
      <span className={`amount ${TONE_CLASS[tone]}`}>
        {amount == null ? "-" : `${amount.gt(0) ? "+" : ""}${fmtMoney(amount, currency, digits)}`}
      </span>
      <span className="text-muted"> / </span>
      <Pct value={pct} />
    </span>
  );
}

export function Pill({
  children,
  className = "",
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded-badge px-1.5 py-px text-[11px] font-medium leading-4 whitespace-nowrap ${className}`}
    >
      {children}
    </span>
  );
}

const KIND_CLASS: Record<OptionKind, string> = {
  "-P": "border-gold/70",
  "-C": "border-info/70",
  "+P": "border-gold/35",
  "+C": "border-info/35",
};

export interface OptionStat {
  kind: OptionKind;
  total: Decimal;
  expired: Decimal;
  assigned: Decimal;
  closed: Decimal;
}

/**
 * Optionsstatistik-Badge je Optionsart: Anteile verfallen (grün),
 * zugeteilt/ausgeübt (rot), geschlossen (grau). Nullanteile entfallen.
 */
export function OptionStatsBadges({ stats }: { stats: OptionStat[] }) {
  if (stats.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {stats.map((s) => {
        const parts = [
          { v: s.expired, cls: "bg-gain/20 text-gain", label: "verfallen" },
          { v: s.assigned, cls: "bg-loss/20 text-loss", label: "zugeteilt/ausgeübt" },
          { v: s.closed, cls: "bg-raised text-silver", label: "geschlossen" },
        ].filter((p) => p.v.gt(0));
        const title = `${s.kind}: ${fmtNumber(s.total, 0)} Kontrakte – ${parts
          .map((p) => `${p.label} ${fmtNumber(p.v, 0)}`)
          .join(", ")}`;
        return (
          <span
            key={s.kind}
            title={title}
            className={`inline-flex items-center overflow-hidden rounded-badge border text-[10px] leading-4 ${KIND_CLASS[s.kind]}`}
          >
            <span className="px-1 font-semibold">{s.kind}</span>
            {parts.map((p) => (
              <span key={p.label} className={`px-1 ${p.cls}`}>
                {fmtNumber(p.v.div(s.total).times(100), 0)} %
              </span>
            ))}
          </span>
        );
      })}
    </span>
  );
}

/** Art eines Instruments als farbiges Kürzel (Aktie, Call, Put, Devisen …). */
export function InstrumentPill({
  assetCategory,
  putCall,
  muted = false,
}: {
  assetCategory: string;
  putCall: "P" | "C" | null;
  muted?: boolean;
}) {
  const [label, cls] =
    putCall === "C"
      ? ["Call", "border-info/50 bg-info/15 text-info"]
      : putCall === "P"
        ? ["Put", "border-gold/50 bg-gold/15 text-gold-text"]
        : assetCategory === "CASH"
          ? ["Devisen", "border-border bg-raised text-silver"]
          : assetCategory === "FUT"
            ? ["Future", "border-border bg-raised text-silver"]
            : ["Aktie", "border-gold bg-panel text-ink"];
  return <Pill className={`border ${cls} ${muted ? "opacity-50" : ""}`}>{label}</Pill>;
}

/** Bestandsangabe als Pill: 100 (Aktien), -6C, -2P. */
export function QuantityPill({
  quantity,
  putCall,
}: {
  quantity: Decimal;
  putCall: "P" | "C" | null;
}) {
  const text = `${fmtNumber(quantity, quantity.isInteger() ? 0 : 2)}${putCall ?? ""}`;
  const cls =
    putCall === "C"
      ? "border-info/70 text-info"
      : putCall === "P"
        ? "border-gold/70 text-gold-text"
        : "border-border-strong text-ink";
  return <Pill className={`border ${cls}`}>{text}</Pill>;
}

export interface TabItem {
  href: string;
  label: string;
}

/** Reiter unter der Kopfzeile, wie "Offene Positionen | Abgeschlossene Positionen". */
export function Tabs({ items, active }: { items: TabItem[]; active: string }) {
  const current = items.find((t) => t.href === active);
  return (
    <>
      {current ? <h1 className="sr-only">{current.label}</h1> : null}
      <nav
        aria-label="Reiter"
        className="-mx-4 -mt-4 mb-4 flex gap-1 overflow-x-auto whitespace-nowrap border-b border-border px-4"
      >
        {items.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={t.href === active ? "page" : undefined}
            className={`border-b-2 px-2 py-2.5 font-display text-xs font-semibold ${
              t.href === active
                ? "border-gold text-ink"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

/** Suchfeld als GET-Formular (funktioniert ohne JavaScript). */
export function SearchForm({
  q,
  hidden = {},
}: {
  q: string;
  hidden?: Record<string, string | undefined>;
}) {
  return (
    <search className="print:hidden">
      <form method="get" className="flex items-center gap-2">
        {Object.entries(hidden).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Suche"
          aria-label="Suche"
          className="w-56 rounded border border-border-strong bg-bg px-3 py-1.5 text-xs"
        />
      </form>
    </search>
  );
}

/** Download der aktuellen Ansicht als CSV (gleiche Suche und Filter). */
export function ExportLink({
  view,
  params,
}: {
  view: string;
  params: Record<string, string | undefined>;
}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
  const qs = sp.toString();
  return (
    <a
      href={`/api/export/${view}${qs ? `?${qs}` : ""}`}
      download
      aria-label="Als CSV exportieren"
      title="Als CSV exportieren (Excel)"
      className="rounded border border-border-strong bg-bg px-2 py-1 text-sm leading-none print:hidden text-muted hover:border-gold hover:text-ink"
      data-testid="export-csv"
    >
      ⤓
    </a>
  );
}

/** Kleines "?" mit Erklärung als Tooltip; Screenreader lesen die Erklärung vor. */
export function Hint({ text }: { text: string }) {
  return (
    <span
      role="img"
      title={text}
      aria-label={`Erklärung: ${text}`}
      className="ml-1 inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full border border-muted/60 align-middle font-sans text-[9px] font-normal leading-none text-muted hover:border-gold hover:text-ink print:hidden"
      data-testid="hint"
    >
      ?
    </span>
  );
}

export function Panel({
  title,
  hint,
  children,
  footer,
  className = "",
}: {
  title?: ReactNode;
  /** Erklärung zum Inhalt, als "?" neben dem Titel. */
  hint?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`flex flex-col rounded border border-border bg-panel ${className}`}>
      {title ? (
        <h2 className="px-4 pt-3 text-center font-display text-sm font-semibold">
          {title}
          {hint ? <Hint text={hint} /> : null}
        </h2>
      ) : hint ? (
        <div className="flex justify-end px-3 pt-2">
          <Hint text={hint} />
        </div>
      ) : null}
      <div className="flex-1 p-4">{children}</div>
      {footer ? (
        <div className="border-t border-border px-4 py-2 text-xs font-semibold">{footer}</div>
      ) : null}
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <section className="rounded border border-border bg-panel p-6 text-sm text-muted">
      {children}
    </section>
  );
}

/** Seitenweise Anzeige über GET-Parameter. */
export function Pagination({
  page,
  pageSize,
  total,
  params,
  sizes = [10, 25, 50, 100],
}: {
  page: number;
  pageSize: number;
  total: number;
  params: Record<string, string | undefined>;
  sizes?: number[];
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number, size = pageSize) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    sp.set("page", String(p));
    sp.set("size", String(size));
    return `?${sp.toString()}`;
  };
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nav = (p: number, label: string, text: string, disabled: boolean) =>
    disabled ? (
      <span aria-hidden className="px-2 text-muted/40">
        {text}
      </span>
    ) : (
      <Link aria-label={label} href={href(p)} className="px-2 hover:text-ink">
        {text}
      </Link>
    );
  return (
    <div className="flex items-center justify-end gap-4 py-2 text-xs text-muted">
      <span>
        Einträge pro Seite:{" "}
        {sizes.map((s) => (
          <Link
            key={s}
            href={href(1, s)}
            className={`px-1 ${s === pageSize ? "font-semibold text-ink" : "hover:text-ink"}`}
          >
            {s}
          </Link>
        ))}
      </span>
      <span>
        {from} – {to} von {total}
      </span>
      <span>
        {nav(1, "Erste Seite", "|‹", page <= 1)}
        {nav(page - 1, "Vorige Seite", "‹", page <= 1)}
        {nav(page + 1, "Nächste Seite", "›", page >= pages)}
        {nav(pages, "Letzte Seite", "›|", page >= pages)}
      </span>
    </div>
  );
}

/** Liest page/size aus den Suchparametern. */
export function pageParams(
  sp: Record<string, string | string[] | undefined>,
  defaultSize: number,
): { page: number; size: number } {
  const num = (v: unknown, d: number) => {
    const n = Number(Array.isArray(v) ? v[0] : v);
    return Number.isInteger(n) && n > 0 ? n : d;
  };
  return { page: num(sp.page, 1), size: Math.min(num(sp.size, defaultSize), 500) };
}

export function str(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export const th = "px-2 py-2 text-left font-normal text-muted";
export const td = "px-2 py-1.5 align-middle";
export const tableClass = "w-full border-collapse text-xs";
export const rowClass =
  "border-t border-border hover:bg-raised has-[[data-row-select]:checked]:bg-raised/70";
