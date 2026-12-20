/** What the team did for a client: marked a direction done, launched new ads, sent an update. Shared by server and client code. */
import { addDays, localDate, todayLocal } from "./dates";

export interface Activity {
  at: number;
  kind: "done" | "launch" | "update";
  /** Direction id, for "done". */
  id?: string;
  /** Direction title at the time, for "done". */
  title?: string;
}
export type ActivityLog = Record<string, Activity[]>; // by client slug, newest first

export const lastOf = (log: Activity[] | undefined, kind: Activity["kind"]) => log?.find((a) => a.kind === kind);

/** The campaign name in a direction title: `Pause "Name": …` → Name. */
export function campaignOf(title?: string): string | undefined {
  return title?.match(/"([^"]+)"/)?.[1];
}

/**
 * What a done item means to the client, in plain words, or null for internal work (sales,
 * tracking, ops) that isn't theirs to read about. Keyed by the direction id's prefix.
 */
export function clientLine(a: Activity): string | null {
  if (a.kind === "launch") return "New ads went live";
  if (a.kind !== "done" || !a.id) return null;
  const name = campaignOf(a.title);
  const c = name ? `"${name}"` : "a campaign";
  if (a.id.startsWith("zero-")) return `Paused ${c}, it wasn't bringing in leads`;
  if (a.id.startsWith("highcpl-")) return `Cut back ${c} to bring the cost per lead down`;
  if (a.id.startsWith("scale-")) return `Put more budget behind ${c}, it's bringing in leads cheaply`;
  if (a.id.startsWith("fatigue-") || a.id.startsWith("ctr-")) return `Refreshed the ads on ${c}`;
  if (a.id.startsWith("rank-")) return `Improved the ads and keywords on ${c} so they show more often`;
  if (a.id === "pacing") return "Adjusted the budget to keep spend on track";
  return null;
}

/** Monday of this week (YYYY-MM-DD, local). */
export function weekStartDate(today = todayLocal()): string {
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
  return addDays(today, -dow);
}

/** This week's Friday (YYYY-MM-DD, local): the team's launch day. */
export function launchDay(today = todayLocal()): string {
  return addDays(weekStartDate(today), 4);
}

export const isThisWeek = (at: number, today = todayLocal()) => localDate(at) >= weekStartDate(today);
