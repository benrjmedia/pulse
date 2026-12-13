import type { DateRange, RangeKey } from "./types";

export const TIMEZONE = process.env.APP_TIMEZONE || "Europe/London";

export const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: "7d", label: "Last 7 days" },
  { key: "14d", label: "Last 14 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "mtd", label: "Month to date" },
  { key: "last_month", label: "Last month" },
];

const dayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date (YYYY-MM-DD) of an instant, in the app timezone. */
export function localDate(d: Date | string | number): string {
  return dayFmt.format(new Date(d));
}

export function todayLocal(): string {
  return localDate(new Date());
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function daysBetween(since: string, until: string): number {
  const a = Date.parse(since + "T00:00:00Z");
  const b = Date.parse(until + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000) + 1;
}

export function eachDay(since: string, until: string): string[] {
  const out: string[] = [];
  for (let d = since; d <= until; d = addDays(d, 1)) out.push(d);
  return out;
}

export function daysInMonth(date: string): number {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseRangeKey(v: string | string[] | undefined): RangeKey {
  const s = Array.isArray(v) ? v[0] : v;
  return RANGE_OPTIONS.some((o) => o.key === s) ? (s as RangeKey) : "30d";
}

export function resolveRange(key: RangeKey, today = todayLocal()): DateRange {
  const label = RANGE_OPTIONS.find((o) => o.key === key)!.label;
  let since: string;
  let until = today;
  switch (key) {
    case "7d":
      since = addDays(today, -6);
      break;
    case "14d":
      since = addDays(today, -13);
      break;
    case "30d":
      since = addDays(today, -29);
      break;
    case "mtd":
      since = today.slice(0, 8) + "01";
      break;
    case "last_month": {
      const firstThis = today.slice(0, 8) + "01";
      until = addDays(firstThis, -1);
      since = until.slice(0, 8) + "01";
      break;
    }
  }
  return { key, label, since, until, days: daysBetween(since, until) };
}

/** The same number of days immediately before the range. */
export function previousRange(r: DateRange): DateRange {
  const until = addDays(r.since, -1);
  const since = addDays(until, -(r.days - 1));
  return { key: r.key, label: "Previous period", since, until, days: r.days };
}

export function prettyDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}
