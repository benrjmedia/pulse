"use client";

import { useId, useRef, useState } from "react";

/**
 * A small daily trend for a stat tile: a 2px line in the de-emphasis colour, the latest day
 * marked, and a hover / keyboard readout of each day. The tile's own number carries the total,
 * so the line only has to show the shape.
 */
export function Sparkline({
  values,
  dates,
  format,
  currency = "GBP",
  label,
}: {
  values: number[];
  dates: string[];
  format: "money" | "count";
  currency?: string;
  /** What's plotted, for screen readers, e.g. "Daily ad spend". */
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const gid = useId();
  const n = values.length;
  if (n < 2 || values.every((v) => v === 0)) return null;
  const W = 120;
  const H = 32;
  const pad = 4;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(v).toFixed(2)}`).join("");
  const area = `${line}L${W},${H}L0,${H}Z`;
  const fmt = (v: number) =>
    format === "money"
      ? new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(v)
      : new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(v);
  const day = (d: string) => {
    const [yy, m, dd] = d.split("-").map(Number);
    return new Date(Date.UTC(yy, m - 1, dd)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  };
  const at = hover ?? null;
  const show = at ?? n - 1;

  const pick = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const i = Math.round(((clientX - r.left) / r.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div className="relative mt-1">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-8 w-full cursor-crosshair overflow-visible outline-none"
        role="img"
        aria-label={`${label}: ${fmt(values[0])} on ${day(dates[0])} to ${fmt(values[n - 1])} on ${day(dates[n - 1])}`}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n - 1) - 1));
          if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? n - 1) + 1));
        }}
        onFocus={() => setHover(n - 1)}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--total)" stopOpacity="0.12" />
            <stop offset="1" stopColor="var(--total)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} />
        <path d={line} fill="none" stroke="var(--total)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {at != null && <line x1={x(at)} x2={x(at)} y1={0} y2={H} stroke="var(--axis)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* The dot is HTML so it stays round when the line stretches to the tile's width. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ left: `${(x(show) / W) * 100}%`, top: `${(y(values[show]) / H) * 100}%`, background: "var(--ink)", boxShadow: "0 0 0 2px var(--surface)" }}
      />
      {at != null && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-sm"
          style={{ left: `${Math.min(85, Math.max(15, (x(at) / W) * 100))}%` }}
        >
          <span className="font-semibold">{fmt(values[at])}</span> <span className="text-ink-2">{day(dates[at])}</span>
        </div>
      )}
    </div>
  );
}
