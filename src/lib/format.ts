export function money(v: number | null | undefined, currency = "GBP", decimals = 0): string {
  if (v == null || !Number.isFinite(v)) return "–";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals,
  }).format(v);
}

export function compactMoney(v: number | null | undefined, currency = "GBP"): string {
  if (v == null || !Number.isFinite(v)) return "–";
  if (Math.abs(v) < 10_000) return money(v, currency);
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(v);
}

export function num(v: number | null | undefined, decimals = 0): string {
  if (v == null || !Number.isFinite(v)) return "–";
  return new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals,
  }).format(v);
}

export function pct(v: number | null | undefined, decimals = 0): string {
  if (v == null || !Number.isFinite(v)) return "–";
  return `${(v * 100).toFixed(decimals)}%`;
}

export function ratio(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

/** Relative change, or null when there is no base to compare with. */
export function change(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

/** "12 Dec" */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: process.env.APP_TIMEZONE || "Europe/London" });
}

/** Minutes as "4 min", "2.5 h" or "3 days". */
export function mins(v: number): string {
  if (v < 1) return "under 1 min";
  if (v < 90) return `${Math.round(v)} min`;
  if (v < 48 * 60) return `${Math.round((v / 60) * 10) / 10} h`;
  return `${Math.round(v / 1440)} days`;
}

export function ago(hours: number): string {
  if (hours < 1) return "just now";
  if (hours < 48) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Error text with the network cause (DNS, refused, timeout) when fetch hides it. */
export function errorText(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  const cause = err.cause?.code ?? err.cause?.message;
  return cause ? `${err.message} (${cause})` : err.message;
}
