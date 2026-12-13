"use client";

import { useEffect, useRef, useState } from "react";

export interface Series {
  key: string;
  label: string;
  color: string; // CSS colour, e.g. var(--meta)
  values: number[];
}

interface Props {
  title: string;
  sub?: string;
  dates: string[];
  series: Series[];
  kind: "line" | "stacked";
  format: "money" | "count";
  currency?: string;
}

const H = 220;
const M = { top: 12, right: 16, bottom: 26, left: 48 };

function niceMax(v: number): { max: number; step: number } {
  if (v <= 0) return { max: 4, step: 1 };
  const raw = v / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { max: step * Math.ceil(v / step), step };
}

function shortDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Rect with a 4px rounded top (data end) and square bottom (baseline end). */
function topRoundedRect(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export default function TrendChart({ title, sub, dates, series, kind, format, currency = "GBP" }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const fmt = (v: number, axis = false) =>
    format === "money"
      ? new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency,
          maximumFractionDigits: 0,
          notation: axis && v >= 10_000 ? "compact" : "standard",
        }).format(v)
      : new Intl.NumberFormat("en-GB", { maximumFractionDigits: axis ? 0 : 1 }).format(v);

  const n = dates.length;
  const plotW = width - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const totals = dates.map((_, i) => series.reduce((s, se) => s + (se.values[i] ?? 0), 0));
  const peak = kind === "stacked" ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values));
  const { max, step } = niceMax(peak);
  const y = (v: number) => M.top + plotH - (v / max) * plotH;
  const band = plotW / Math.max(1, n);
  const xLine = (i: number) => (n === 1 ? M.left + plotW / 2 : M.left + (i * plotW) / (n - 1));
  const xCenter = (i: number) => (kind === "line" ? xLine(i) : M.left + band * i + band / 2);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const labelEvery = Math.max(1, Math.ceil(n / Math.floor(plotW / 64)));

  const indexAt = (clientX: number) => {
    const rect = wrap.current!.getBoundingClientRect();
    const x = clientX - rect.left - M.left;
    const i = kind === "line" ? Math.round((x / plotW) * (n - 1)) : Math.floor(x / band);
    return Math.max(0, Math.min(n - 1, i));
  };

  const barW = Math.min(24, Math.max(2, band - 4));
  const GAP = 2;

  // End labels on lines only when the ends sit well apart.
  const ends = kind === "line" && n > 1 ? series.map((s) => ({ s, y: y(s.values[n - 1] ?? 0) })) : [];
  const endsApart = ends.length > 0 && ends.every((a, i) => ends.every((b, j) => i === j || Math.abs(a.y - b.y) >= 24));

  const hx = hover != null ? xCenter(hover) : 0;
  const tooltipLeft = hx + 12 + 180 > width ? hx - 12 - 180 : hx + 12;

  return (
    <figure className="card p-4">
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{title}</div>
          {sub && <div className="mt-0.5 text-xs text-ink-2">{sub}</div>}
        </div>
        {series.length > 1 && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
            {series.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                {kind === "line" ? (
                  <span className="inline-block h-0.5 w-3.5 rounded" style={{ background: s.color }} aria-hidden="true" />
                ) : (
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
                )}
                {s.label}
              </span>
            ))}
          </div>
        )}
      </figcaption>

      <div
        ref={wrap}
        className="relative outline-none"
        onPointerMove={(e) => setHover(indexAt(e.clientX))}
        onPointerLeave={() => setHover(null)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
          if (e.key === "Escape") setHover(null);
        }}
        onBlur={() => setHover(null)}
        aria-label={`${title}. Use the arrow keys to read daily values.`}
      >
        <svg width={width} height={H} role="img" aria-label={title} className="block">
          {/* grid + y ticks */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--line)"} strokeWidth={1} />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink-2)" className="tabular">
                {fmt(t, true)}
              </text>
            </g>
          ))}
          {/* x labels */}
          {dates.map((d, i) =>
            i % labelEvery === 0 ? (
              <text key={d} x={xCenter(i)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--ink-2)">
                {shortDate(d)}
              </text>
            ) : null,
          )}

          {/* hover band / crosshair (under the data) */}
          {hover != null && kind === "stacked" && (
            <rect x={M.left + band * hover} y={M.top} width={band} height={plotH} fill="var(--hover)" />
          )}

          {kind === "stacked" &&
            dates.map((d, i) => {
              let acc = 0;
              const nonZero = series.map((s, k) => ((s.values[i] ?? 0) > 0 ? k : -1)).filter((k) => k >= 0);
              const topK = nonZero[nonZero.length - 1];
              return (
                <g key={d}>
                  {series.map((s, k) => {
                    const v = s.values[i] ?? 0;
                    if (v <= 0) return null;
                    const y0 = y(acc);
                    acc += v;
                    const y1 = y(acc);
                    const gap = k === topK ? 0 : GAP; // surface gap above each lower segment
                    const h = Math.max(0, y0 - y1 - gap);
                    const x = xCenter(i) - barW / 2;
                    return k === topK ? (
                      <path key={s.key} d={topRoundedRect(x, y1, barW, y0 - y1)} fill={s.color} />
                    ) : (
                      <rect key={s.key} x={x} y={y1 + gap} width={barW} height={h} fill={s.color} />
                    );
                  })}
                </g>
              );
            })}

          {kind === "line" && (
            <>
              {hover != null && (
                <line x1={hx} x2={hx} y1={M.top} y2={M.top + plotH} stroke="var(--axis)" strokeWidth={1} />
              )}
              {series.map((s) => (
                <path
                  key={s.key}
                  d={s.values.map((v, i) => `${i ? "L" : "M"}${xLine(i)},${y(v)}`).join("")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
              {series.map((s) => {
                const i = hover ?? n - 1;
                return (
                  <circle key={s.key} cx={xLine(i)} cy={y(s.values[i] ?? 0)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                );
              })}
              {endsApart &&
                hover == null &&
                ends.map(({ s, y: ey }) => (
                  <text key={s.key} x={xLine(n - 1) - 8} y={ey - 9} textAnchor="end" fontSize={11} fontWeight={600} fill="var(--ink)" className="tabular">
                    {fmt(s.values[n - 1] ?? 0)}
                  </text>
                ))}
            </>
          )}
        </svg>

        {hover != null && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-[180px] rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: tooltipLeft }}
            role="status"
          >
            <div className="mb-1 font-medium">{shortDate(dates[hover])}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-3 py-0.5">
                <span className="inline-flex items-center gap-1.5 text-ink-2">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                  {s.label}
                </span>
                <span className="tabular font-medium">{fmt(s.values[hover] ?? 0)}</span>
              </div>
            ))}
            {series.length > 1 && (
              <div className="mt-1 flex justify-between border-t border-line pt-1 font-medium">
                <span className="text-ink-2">Total</span>
                <span className="tabular">{fmt(totals[hover])}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-ink-2 hover:text-ink">Show as table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Date</th>
                {series.map((s) => (
                  <th key={s.key} className="num">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dates.map((d, i) => (
                <tr key={d}>
                  <td>{shortDate(d)}</td>
                  {series.map((s) => (
                    <td key={s.key} className="num">{fmt(s.values[i] ?? 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
