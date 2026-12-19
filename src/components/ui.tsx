import { DirectionActions, HiddenNote } from "./DirectionActions";
import { keysOf, knownOwners, todoFor, type Todos } from "@/lib/todo-shared";
import Link from "next/link";
import { RANGE_OPTIONS } from "@/lib/dates";
import { pct } from "@/lib/format";
import type { Channel, ClientReport, Direction, RangeKey, Severity, SourceStatus } from "@/lib/types";

// ---------- icons (shape carries meaning too, never colour alone) ----------

export function SeverityIcon({ severity, size = 16 }: { severity: Severity | "good"; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": true } as const;
  switch (severity) {
    case "critical":
      return (
        <svg {...common}>
          <path d="M5.2 1h5.6L15 5.2v5.6L10.8 15H5.2L1 10.8V5.2z" fill="var(--critical)" />
          <path d="M8 4.5v4.2M8 11.2v.1" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "warning":
      return (
        <svg {...common}>
          <path d="M8 1.5 15 14H1z" fill="var(--warning)" strokeLinejoin="round" />
          <path d="M8 6v3.6M8 11.6v.1" stroke="#0b0b0b" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "opportunity":
    case "good":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7" fill="var(--good)" />
          {severity === "good" ? (
            <path d="m4.8 8.2 2.1 2.1 4.3-4.4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M5.5 10.5 10.5 5.5M6.5 5.5h4v4" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7" fill="none" stroke="var(--ink-2)" strokeWidth="1.5" />
          <path d="M8 7.2v4M8 4.8v.1" stroke="var(--ink-2)" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
  }
}

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Fix now",
  warning: "This week",
  opportunity: "Opportunity",
  info: "FYI",
};

export function SeverityTag({ severity }: { severity: Severity }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
      <SeverityIcon severity={severity} size={14} />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function HealthChip({ health }: { health: ClientReport["health"] }) {
  const map = {
    on_track: { icon: "good" as const, label: "On track" },
    attention: { icon: "warning" as const, label: "Needs attention" },
    at_risk: { icon: "critical" as const, label: "At risk" },
  }[health];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2 py-0.5 text-xs font-medium">
      <SeverityIcon severity={map.icon} size={13} />
      {map.label}
    </span>
  );
}

export const CHANNEL_LABEL: Record<Channel, string> = { meta: "Meta", google: "Google", other: "Organic / other" };

export function ChannelDot({ channel }: { channel: Channel }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
      style={{ background: `var(--${channel})` }}
    />
  );
}

export function SourceBadges({ sources }: { sources: ClientReport["sources"] }) {
  const items: [string, SourceStatus][] = [
    ["Meta", sources.meta],
    ["Google", sources.google],
    ["GHL", sources.ghl],
  ];
  const style = (s: SourceStatus) =>
    s.state === "live"
      ? { background: "var(--good)" }
      : s.state === "error"
        ? { background: "var(--critical)" }
        : s.state === "demo"
          ? { background: "var(--ink-2)" }
          : { border: "1.5px solid var(--ink-2)" };
  const word = { live: "Live", demo: "Sample data", off: "Not connected", error: "Error" };
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
      {items.map(([name, s]) => (
        <span key={name} className="inline-flex items-center gap-1.5" title={s.message}>
          <span className="inline-block h-2 w-2 rounded-full" style={style(s)} aria-hidden="true" />
          {name}: {word[s.state]}
        </span>
      ))}
    </div>
  );
}

// ---------- stat tile ----------

export function StatTile({
  label,
  value,
  sub,
  delta,
  upIsGood = true,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
  delta?: number | null;
  /** true: up is good, false: down is good, null: neither (just show the change). */
  upIsGood?: boolean | null;
}) {
  let deltaEl: React.ReactNode = null;
  if (delta != null && Number.isFinite(delta)) {
    const flat = Math.abs(delta) < 0.005;
    const good = flat || upIsGood == null ? null : delta > 0 === upIsGood;
    deltaEl = (
      <span
        className={`text-xs font-medium ${good == null ? "text-ink-2" : good ? "text-good-text" : "text-bad-text"}`}
      >
        {flat ? "No change" : `${delta > 0 ? "▲" : "▼"} ${pct(Math.abs(delta))}`}
        <span className="font-normal text-ink-2"> vs previous</span>
      </span>
    );
  }
  return (
    <div className="card flex flex-col gap-1 p-4">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="text-2xl font-semibold tracking-tight">{value}</div>
      {deltaEl}
      {sub && <div className="text-xs text-ink-2">{sub}</div>}
    </div>
  );
}

// ---------- range tabs ----------

export function RangeTabs({ current, basePath }: { current: RangeKey; basePath: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 text-sm">
      {RANGE_OPTIONS.map((o) => (
        <Link
          key={o.key}
          href={`${basePath}?range=${o.key}`}
          className={`rounded-md px-2.5 py-1 ${o.key === current ? "bg-ink font-medium text-surface" : "text-ink-2 hover:bg-hover hover:text-ink"}`}
          aria-current={o.key === current ? "page" : undefined}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}

export function RefreshLink({ basePath, range, fetchedAt }: { basePath: string; range: RangeKey; fetchedAt?: number }) {
  const mins = fetchedAt ? Math.max(0, Math.round((Date.now() - fetchedAt) / 60_000)) : null;
  const age =
    mins == null ? null : mins < 1 ? "Updated just now" : mins < 90 ? `Updated ${mins} min ago` : `Updated ${Math.round(mins / 60)}h ago`;
  return (
    <span className="text-xs text-ink-2">
      {age && <span title="Data is kept for a few minutes so pages load fast">{age} · </span>}
      <Link href={`${basePath}?range=${range}&fresh=1`} className="underline-offset-2 hover:text-ink hover:underline">
        Refresh data
      </Link>
    </span>
  );
}

// ---------- section + directions ----------

export function Section({
  title,
  sub,
  children,
  right,
  className = "",
}: {
  title: string;
  sub?: React.ReactNode;
  children: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-ink-2">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function DirectionItem({
  d,
  showClient = false,
  footer,
  compact = false,
}: {
  d: Direction;
  showClient?: boolean;
  footer?: React.ReactNode;
  /** Title only: for done / snoozed items. */
  compact?: boolean;
}) {
  return (
    <li className="flex gap-3 border-b border-line px-4 py-3.5 last:border-b-0">
      <div className="pt-0.5">
        <SeverityIcon severity={d.severity} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
          <span className="font-medium text-ink">{SEVERITY_LABEL[d.severity]}</span>
          <span aria-hidden="true">·</span>
          <span>{d.area}</span>
          {showClient && (
            <>
              <span aria-hidden="true">·</span>
              {(d.clients ?? [{ slug: d.clientSlug, name: d.clientName }]).map((c, i) => (
                <span key={c.slug}>
                  {i > 0 && ", "}
                  <Link href={`/clients/${c.slug}`} className="font-medium text-ink underline-offset-2 hover:underline">
                    {c.name}
                  </Link>
                </span>
              ))}
            </>
          )}
        </div>
        <p className={`text-sm leading-snug ${compact ? "text-ink-2" : "font-semibold"}`}>{d.title}</p>
        {!compact && (
          <>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{d.why}</p>
            <p className="mt-2 rounded-md bg-hover px-3 py-2 text-[13px] leading-relaxed">
              <span className="font-semibold">Do this: </span>
              {d.action}
            </p>
          </>
        )}
        {footer}
      </div>
    </li>
  );
}

export function DirectionList({
  directions,
  showClient = false,
  empty = "Nothing needs doing. Nice.",
  todos,
  limit,
}: {
  directions: Direction[];
  showClient?: boolean;
  empty?: string;
  /** Team to-dos: adds Done / Snooze / Assign and tucks away what's been dealt with. */
  todos?: Todos;
  limit?: number;
}) {
  const now = Date.now();
  const rows = directions.map((d) => ({ d, t: todos ? todoFor(todos, d, now) : null }));
  const open = rows.filter((r) => !r.t?.hidden).slice(0, limit);
  const hidden = rows.filter((r) => r.t?.hidden);
  const owners = todos ? knownOwners(todos) : [];
  return (
    <>
      {open.length ? (
        <ul>
          {open.map(({ d, t }) => (
            <DirectionItem
              key={`${d.clientSlug}-${d.id}`}
              d={d}
              showClient={showClient}
              footer={todos && <DirectionActions keys={keysOf(d)} owner={t?.owner} owners={owners} />}
            />
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-2 px-4 py-6 text-sm text-ink-2">
          <SeverityIcon severity="good" /> {hidden.length ? "Everything here has been dealt with for now." : empty}
        </div>
      )}
      {hidden.length > 0 && (
        <details className="border-t border-line">
          <summary className="cursor-pointer px-4 py-2.5 text-xs text-ink-2 hover:text-ink">
            {hidden.length} done or snoozed
          </summary>
          <ul>
            {hidden.map(({ d, t }) => (
              <DirectionItem
                key={`${d.clientSlug}-${d.id}`}
                d={d}
                showClient={showClient}
                compact
                footer={<HiddenNote keys={keysOf(d)} status={t?.status} until={t?.until} />}
              />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function SeverityCounts({ directions }: { directions: Direction[] }) {
  const counts = (["critical", "warning", "opportunity"] as Severity[])
    .map((s) => [s, directions.filter((d) => d.severity === s).length] as const)
    .filter(([, n]) => n > 0);
  if (!counts.length) return <span className="text-ink-2">–</span>;
  return (
    <span className="inline-flex items-center gap-2.5">
      {counts.map(([s, n]) => (
        <span key={s} className="inline-flex items-center gap-1" title={SEVERITY_LABEL[s]}>
          <SeverityIcon severity={s} size={13} />
          <span className="tabular">{n}</span>
          <span className="sr-only">{SEVERITY_LABEL[s]}</span>
        </span>
      ))}
    </span>
  );
}

export function Skeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-64 rounded-md bg-line" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-24 rounded-xl bg-line" />
        ))}
      </div>
      <div className="h-72 rounded-xl bg-line" />
      <div className="h-72 rounded-xl bg-line" />
    </div>
  );
}
