/**
 * Planned changes per client: ads off for a while, the budget at a share of normal, or a note
 * ("Christmas", "new offer from Monday"). Logged by the team, not hard-coded, so seasonal changes
 * don't read as problems: the directions, pacing, the AI summary, the morning email and client
 * updates all take them into account. Shared by server and client code.
 */
import { addDays } from "./dates";

export type PlanKind = "off" | "budget" | "note";

export interface Plan {
  id: string;
  kind: PlanKind;
  /** First day (YYYY-MM-DD, local). */
  from: string;
  /** Last day, inclusive. Not set: until it's ended. */
  until?: string;
  /** For "budget": share of the normal budget, 1–99 (%). */
  pct?: number;
  /** Why, in a few words: "Christmas". */
  note?: string;
  /** When it was logged (ms). */
  at: number;
}
export type Plans = Record<string, Plan[]>; // by client slug

export const isActive = (p: Plan, date: string) => p.from <= date && (!p.until || date <= p.until);

/** What's in force on a date: ads off wins over a lower budget; notes listed too. */
export function planOn(plans: Plan[] | undefined, date: string): { off?: Plan; budget?: Plan; notes: Plan[] } {
  const on = (plans ?? []).filter((p) => isActive(p, date));
  return { off: on.find((p) => p.kind === "off"), budget: on.find((p) => p.kind === "budget"), notes: on.filter((p) => p.kind === "note") };
}

/** Share of the normal budget planned for a day: 0 when ads are off, pct/100 when lowered, else 1. */
export function budgetShare(plans: Plan[] | undefined, date: string): number {
  const { off, budget } = planOn(plans, date);
  return off ? 0 : budget?.pct != null ? budget.pct / 100 : 1;
}

/** Active or starting later, soonest first; then the ones that ended in the last `pastDays`. */
export function relevantPlans(plans: Plan[] | undefined, today: string, pastDays = 14): { now: Plan[]; next: Plan[]; past: Plan[] } {
  const all = [...(plans ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  return {
    now: all.filter((p) => isActive(p, today)),
    next: all.filter((p) => p.from > today),
    past: all.filter((p) => p.until && p.until < today && p.until >= addDays(today, -pastDays)).reverse(),
  };
}

const day = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** "Mon 4 Jan": the first day back to normal. */
export const backOn = (p: Plan) => (p.until ? day(addDays(p.until, 1)) : undefined);

/** For the team: "Ads off until Sun 3 Jan, back Mon 4 Jan · Christmas". */
export function planLabel(p: Plan, today?: string): string {
  const what = p.kind === "off" ? "Ads off" : p.kind === "budget" ? `Budget at ${p.pct}%` : (p.note ?? "Note");
  const started = today && p.from <= today;
  const span = p.until
    ? started
      ? `until ${day(p.until)}, back ${backOn(p)}`
      : `${day(p.from)} – ${day(p.until)}, back ${backOn(p)}`
    : started
      ? `since ${day(p.from)}, until ended`
      : `from ${day(p.from)}`;
  const why = p.kind !== "note" && p.note ? ` · ${p.note}` : "";
  return `${what} ${span}${why}`;
}

/** For the AI summary and anywhere a plain sentence helps. */
export function planSentence(p: Plan): string {
  const span = p.until ? `from ${p.from} to ${p.until} (back to normal ${addDays(p.until, 1)})` : `from ${p.from}, no end date yet`;
  const what = p.kind === "off" ? "Ads are switched off on purpose" : p.kind === "budget" ? `The ad budget is cut to ${p.pct}% of normal on purpose` : `Note: ${p.note}`;
  return `${what} ${span}${p.kind !== "note" && p.note ? ` (${p.note})` : ""}.`;
}
