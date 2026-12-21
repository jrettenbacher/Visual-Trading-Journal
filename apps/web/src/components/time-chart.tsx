"use client";

import { useEffect, useRef, useState } from "react";
import { IX } from "./charts";

export interface TimePoint {
  /** Eindeutiger Schlüssel, z. B. Datum oder Zeitraum. */
  id: string;
  /** Achsenbeschriftung, z. B. Datum. */
  label: string;
  value: number;
  /** Formatierter Wert für den Tooltip. */
  display: string;
  /** Optionaler Zusatz im Tooltip, z. B. Einzahlung. */
  note?: string;
}

const PAD = { left: 64, right: 12, top: 10, bottom: 22 };

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) return [min];
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step / 1e6; v += step) out.push(v);
  return out;
}

function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(".", ",")} Mio.`;
  if (a >= 1e3) return `${Math.round(v / 1e3)}K`;
  return String(Math.round(v));
}

/**
 * Zeitreihe als Linie oder Säulen mit einer Achse, Fadenkreuz und Tooltip.
 * Ein- und Auszahlungen erscheinen als Markierung auf der Linie.
 */
export function TimeChart({
  points,
  kind,
  height = 220,
  color = IX.gold,
  unit,
  label,
}: {
  points: TimePoint[];
  kind: "line" | "bar";
  height?: number;
  color?: string;
  unit: string;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Breite erst nach dem Messen setzen, damit die Grafik schmale Bildschirme nicht verbreitert.
  const [measured, setWidth] = useState<number | null>(null);
  const width = measured ?? 0;
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setWidth(Math.max(260, Math.floor(e.contentRect.width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (points.length === 0) {
    return <p className="py-10 text-center text-xs text-muted">Keine Daten</p>;
  }
  const values = points.map((p) => p.value);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const ticks = niceTicks(lo, hi);
  const yMin = Math.min(lo, ticks[0] ?? lo);
  const yMax = Math.max(hi, ticks.at(-1) ?? hi);
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const y = (v: number) =>
    PAD.top + (yMax === yMin ? plotH / 2 : ((yMax - v) / (yMax - yMin)) * plotH);
  const n = points.length;
  const band = plotW / n;
  const x = (i: number) =>
    kind === "bar"
      ? PAD.left + band * i + band / 2
      : PAD.left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const labelEvery = Math.max(1, Math.ceil(n / Math.floor(plotW / 70)));
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.value)}`).join(" ");
  const h = hover != null ? points[hover] : null;

  return (
    <div ref={ref} className="relative w-full" style={{ minHeight: height }}>
      {measured == null ? null : (
        <>
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const px = e.clientX - rect.left - PAD.left;
              const i = kind === "bar" ? Math.floor(px / band) : Math.round((px / plotW) * (n - 1));
              setHover(i >= 0 && i < n ? i : null);
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y(t)}
                  y2={y(t)}
                  style={{ stroke: t === 0 ? IX.lineStrong : IX.line }}
                  strokeDasharray={t === 0 ? undefined : "2 3"}
                />
                <text
                  x={PAD.left - 6}
                  y={y(t) + 3}
                  textAnchor="end"
                  className={`fill-muted text-[10px] ${unit === "%" ? "" : "amount"}`}
                >
                  {compact(t)} {unit}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              i % labelEvery === 0 ? (
                <text
                  key={`l${p.id}`}
                  x={x(i)}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted text-[10px]"
                >
                  {p.label}
                </text>
              ) : null,
            )}
            {kind === "line" ? (
              <>
                <path
                  d={line}
                  fill="none"
                  style={{ stroke: color }}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
                {points.map((p, i) =>
                  p.note ? (
                    <circle
                      key={`m${p.id}`}
                      cx={x(i)}
                      cy={y(p.value)}
                      r={4}
                      style={{ fill: IX.info, stroke: IX.surface }}
                      strokeWidth={2}
                    />
                  ) : null,
                )}
              </>
            ) : (
              points.map((p, i) => {
                const top = y(Math.max(0, p.value));
                const bottom = y(Math.min(0, p.value));
                const bw = Math.max(1, Math.min(28, band - 2));
                return (
                  <rect
                    key={`b${p.id}`}
                    x={x(i) - bw / 2}
                    y={top}
                    width={bw}
                    height={Math.max(1, bottom - top)}
                    rx={Math.min(3, bw / 3)}
                    style={{ fill: p.value < 0 ? IX.negative : color }}
                    opacity={hover == null || hover === i ? 1 : 0.6}
                  />
                );
              })
            )}
            {h && hover != null ? (
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={PAD.top + plotH}
                style={{ stroke: IX.muted }}
                strokeDasharray="3 3"
              />
            ) : null}
          </svg>
          {h && hover != null ? (
            <div
              className="pointer-events-none absolute top-1 rounded border border-border bg-nav px-2 py-1 text-xs shadow-float"
              style={{
                left: Math.min(width - 180, Math.max(0, x(hover) + 10)),
              }}
            >
              <div className="text-muted">{h.label}</div>
              <div className="amount font-semibold">{h.display}</div>
              {h.note ? <div className="text-[11px] text-info">{h.note}</div> : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
