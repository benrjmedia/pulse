import { mins as minsText, num, pct } from "@/lib/format";
import type { ReplyBucket, SpeedToLead } from "@/lib/types";
import { SeverityIcon } from "./ui";

// ---------- meter: one ratio against a limit ----------

export type Tone = "good" | "warning" | "critical" | "neutral";
const FILL: Record<Tone, string> = { good: "var(--good)", warning: "var(--warning)", critical: "var(--critical)", neutral: "var(--total)" };

/**
 * A single share (0–1) as a bar on a track. Tone carries state, so it always comes with an icon
 * or words beside it. `mark` draws a target line, e.g. the 80% aim.
 */
export function Meter({ value, tone = "neutral", mark, label, height = 8 }: { value: number | null; tone?: Tone; mark?: number; label: string; height?: number }) {
  const v = value == null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(1, value));
  return (
    <div
      className="relative w-full rounded-full"
      style={{ height, background: "var(--total-track)" }}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value == null ? undefined : Math.round(v * 100)}
    >
      <div className="h-full rounded-full" style={{ width: v > 0 ? `max(${v * 100}%, ${height}px)` : 0, background: FILL[tone] }} />
      {mark != null && (
        <div className="absolute -top-1 w-0.5 rounded-full" style={{ left: `${mark * 100}%`, height: height + 8, background: "var(--ink-2)" }} title={`Aim: ${pct(mark)}`} />
      )}
    </div>
  );
}

/** The icon that goes with a tone, so colour never carries state alone. Nothing for neutral. */
export function ToneIcon({ tone, size = 12 }: { tone: Tone; size?: number }) {
  return tone === "neutral" ? null : <SeverityIcon severity={tone} size={size} />;
}

// ---------- reply speed: leads by how long the first reply took ----------

export const BUCKET_COLOR: Record<ReplyBucket, string> = {
  "5m": "var(--r5m)",
  "1h": "var(--r1h)",
  "24h": "var(--r24h)",
  later: "var(--rlater)",
  none: "var(--critical)",
};

/** Which reply-speed band a first reply falls in; null means no reply yet. */
export function replyBucket(mins: number | null): ReplyBucket {
  if (mins === null) return "none";
  return mins <= 5 ? "5m" : mins <= 60 ? "1h" : mins <= 1440 ? "24h" : "later";
}

/** A lead's first reply as a coloured dot and the time, or "No reply" with the critical icon. */
export function ReplyChip({ mins }: { mins: number | null | undefined }) {
  if (mins === undefined) return <span className="text-ink-2">–</span>;
  const b = replyBucket(mins);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${b === "none" ? "border-critical text-bad-text" : "border-line"}`}>
      {b === "none" ? (
        <SeverityIcon severity="critical" size={11} />
      ) : (
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: BUCKET_COLOR[b] }} aria-hidden="true" />
      )}
      {mins === null ? "No reply" : minsText(mins)}
    </span>
  );
}

export function within5Tone(v: number | null | undefined): Tone {
  if (v == null) return "neutral";
  return v >= 0.8 ? "good" : v >= 0.5 ? "warning" : "critical";
}

/** Thin bar of the whole week, fastest replies first and "no reply" last. Figures sit beside it. */
export function ReplySplit({ speed, height = 8 }: { speed: SpeedToLead; height?: number }) {
  const total = speed.leads || 1;
  const parts = speed.buckets.filter((b) => b.count > 0);
  return (
    <div
      className="flex w-full gap-0.5 overflow-hidden rounded-full"
      style={{ height }}
      role="img"
      aria-label={`First reply: ${speed.buckets.map((b) => `${b.label} ${b.count}`).join(", ")}`}
    >
      {parts.map((b) => (
        <div key={b.key} style={{ width: `${(b.count / total) * 100}%`, background: BUCKET_COLOR[b.key] }} title={`${b.label}: ${b.count} (${pct(b.count / total)})`} />
      ))}
    </div>
  );
}

export function ReplyLegend() {
  const items: [ReplyBucket, string][] = [["5m", "Under 5 min"], ["1h", "5–60 min"], ["24h", "1–24 h"], ["later", "Over a day"], ["none", "No reply"]];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
      {items.map(([k, l]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          {k === "none" ? <SeverityIcon severity="critical" size={11} /> : <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: BUCKET_COLOR[k] }} aria-hidden="true" />}
          {l}
        </span>
      ))}
    </div>
  );
}

/** One bar per band, on one baseline, so the bands compare exactly. Count at each tip. */
export function ReplyBars({ speed }: { speed: SpeedToLead }) {
  const max = Math.max(1, ...speed.buckets.map((b) => b.count));
  return (
    <ul className="space-y-2">
      {speed.buckets.map((b) => (
        <li key={b.key} className="grid grid-cols-[92px_1fr] items-center gap-3 text-xs" title={`${b.label}: ${b.count} of ${speed.leads} leads`}>
          <span className={`inline-flex items-center gap-1.5 ${b.key === "none" ? "font-medium text-ink" : "text-ink-2"}`}>
            {b.key === "none" && <SeverityIcon severity="critical" size={11} />}
            {b.label}
          </span>
          <span className="flex items-center gap-2">
            <span
              className="h-4 rounded-r"
              style={{ width: b.count ? `max(${(b.count / max) * 100}%, 3px)` : 0, background: BUCKET_COLOR[b.key], maxWidth: "calc(100% - 2.5rem)" }}
            />
            <span className="tabular text-sm font-semibold">{num(b.count)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------- plain bar: one value against the biggest in its column ----------

/** A thin bar sized against the column's biggest value, so rows compare at a glance. */
export function Bar({ value, max, color = "var(--total)", height = 6, label, align = "left" }: { value: number; max: number; color?: string; height?: number; label?: string; align?: "left" | "right" }) {
  const v = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={`flex w-full ${align === "right" ? "justify-end" : ""}`} style={{ height }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="h-full rounded-full" style={{ width: v > 0 ? `max(${v * 100}%, ${height}px)` : 0, background: color }} />
    </div>
  );
}

// ---------- cost per lead against its target ----------

/** On target, up to 50% over (what Pulse calls "watch it"), or further over (where it says cut back). */
export function cplTone(cpl: number | null | undefined, target: number): Tone {
  if (cpl == null || !target) return "neutral";
  return cpl <= target ? "good" : cpl <= target * 1.5 ? "warning" : "critical";
}

/** CPL on a track twice the target, with the target marked half-way. */
export function CplMeter({ cpl, target, label = "Cost per lead against target" }: { cpl: number | null; target: number; label?: string }) {
  if (cpl == null || !target) return null;
  return <Meter value={cpl / (target * 2)} tone={cplTone(cpl, target)} mark={0.5} label={label} height={6} />;
}
