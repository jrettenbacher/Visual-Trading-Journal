/**
 * Diagramme als SVG ohne externe Bibliotheken (CSP: keine fremden Skripte).
 * Zahlen werden hier nur für die Geometrie als number genutzt; Beträge
 * kommen fertig formatiert als Text.
 */

/**
 * Farben des ix-Designsystems als CSS-Variablen (globals.css), damit
 * Diagramme dem hellen Thema und der Druckansicht folgen. In SVG greifen
 * Variablen nur über `style`, nicht über Attribute wie `fill="…"`.
 */
export const IX = {
  gold: "var(--color-gold)",
  ink: "var(--color-ink)",
  muted: "var(--color-muted)",
  line: "var(--color-border)",
  lineStrong: "var(--color-border-strong)",
  surface: "var(--color-panel)",
  positive: "var(--color-gain)",
  negative: "var(--color-loss)",
  warning: "var(--color-warning)",
  info: "var(--color-info)",
} as const;

/** Reihenfolge der Diagrammfarben: Gold-, Info- und Silberstufen der Markenpalette. */
export const SERIES = [1, 2, 3, 4, 5, 6, 7].map((i) => `var(--color-series-${i})`);
export const OTHER_COLOR = "var(--color-series-other)";

export interface Slice {
  label: string;
  value: number;
  display: string;
  color: string;
}

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
  const [x1, y1] = p(from);
  const [x2, y2] = p(to);
  const large = to - from > Math.PI ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

/** Ring mit Legende (Name, Anteil, Betrag) daneben. */
export function Donut({ slices, empty = "Keine Daten" }: { slices: Slice[]; empty?: string }) {
  const visible = slices.filter((s) => s.value > 0);
  const total = visible.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return <p className="py-10 text-center text-xs text-muted">{empty}</p>;
  const size = 180;
  const r = 70;
  const stroke = 26;
  let angle = 0;
  const gap = visible.length > 1 ? 0.02 : 0;
  return (
    <div className="flex flex-wrap items-center justify-center gap-6">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={visible.map((s) => `${s.label} ${s.display}`).join(", ")}
      >
        {visible.length === 1 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            style={{ stroke: visible[0]?.color }}
            strokeWidth={stroke}
          >
            <title>{`${visible[0]?.label}: ${visible[0]?.display}`}</title>
          </circle>
        ) : (
          visible.map((s) => {
            const from = angle;
            const sweep = (s.value / total) * Math.PI * 2;
            angle += sweep;
            const to = Math.max(from, from + sweep - gap);
            return (
              <path
                key={s.label}
                d={arc(size / 2, size / 2, r, from, to)}
                fill="none"
                style={{ stroke: s.color }}
                strokeWidth={stroke}
              >
                <title>{`${s.label}: ${s.display} (${((s.value / total) * 100).toFixed(1).replace(".", ",")} %)`}</title>
              </path>
            );
          })
        )}
      </svg>
      <ul className="space-y-1.5 text-xs">
        {visible.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block size-2.5 rounded-sm"
              style={{ background: s.color }}
            />
            <span className="font-semibold">{s.label}</span>
            <span className="text-muted">
              {((s.value / total) * 100).toFixed(1).replace(".", ",")} %
            </span>
            <span className="amount">{s.display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface GaugeZone {
  to: number;
  color: string;
}

/** Halbkreis-Anzeige mit Ampelzonen und Zeiger (Hebel, Cashquote). */
export function Gauge({
  label,
  value,
  display,
  min,
  max,
  zones,
  ticks,
}: {
  label: string;
  value: number | null;
  display: string;
  min: number;
  max: number;
  zones: GaugeZone[];
  ticks: number[];
}) {
  const w = 220;
  const h = 150;
  const cx = w / 2;
  const cy = 100;
  const r = 80;
  const toAngle = (v: number) =>
    -Math.PI / 2 + ((Math.min(Math.max(v, min), max) - min) / (max - min)) * Math.PI;
  let from = min;
  const zoneColor =
    value == null ? IX.muted : (zones.find((z) => value <= z.to)?.color ?? zones.at(-1)?.color);
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`${label}: ${display}`}
      className="mx-auto"
    >
      {zones.map((z) => {
        const d = arc(cx, cy, r, toAngle(from), toAngle(z.to));
        from = z.to;
        return (
          <path
            key={z.to}
            d={d}
            fill="none"
            style={{ stroke: z.color }}
            strokeWidth={10}
            opacity={0.8}
          />
        );
      })}
      {ticks.map((t) => {
        const a = toAngle(t);
        return (
          <text
            key={t}
            x={cx + (r + 14) * Math.sin(a)}
            y={cy - (r + 14) * Math.cos(a) + 3}
            textAnchor="middle"
            className="fill-muted text-[9px]"
          >
            {t}
          </text>
        );
      })}
      {value != null ? (
        <line
          x1={cx}
          y1={cy}
          x2={cx + (r - 16) * Math.sin(toAngle(value))}
          y2={cy - (r - 16) * Math.cos(toAngle(value))}
          style={{ stroke: IX.ink }}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ) : null}
      <circle cx={cx} cy={cy} r={4} style={{ fill: IX.ink }} />
      <text x={cx} y={cy + 22} textAnchor="middle" className="fill-ink text-[13px]">
        {label}
      </text>
      <text
        x={cx}
        y={cy + 42}
        textAnchor="middle"
        className="font-display text-[16px] font-semibold"
        style={{ fill: zoneColor }}
      >
        {display}
      </text>
    </svg>
  );
}
