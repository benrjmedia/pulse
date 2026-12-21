/**
 * "We're on it" updates to clients, daily or every other day: new leads since the last update,
 * what the team has done (from the activity log), what's next, and any leads still waiting on them.
 * Written in the agency's voice; the team can edit it before sending.
 */
import { clientLine, lastOf, type Activity } from "./activity-shared";
import { backOn, planOn, type Plan } from "./plans-shared";
import { leadWork } from "./bump";
import { addDays, daysBetween, localDate } from "./dates";
import { money, num } from "./format";
import type { ClientConfig, ClientReport } from "./types";

export interface UpdateStatus {
  /** 0 = off, 1 = daily, 2 = every other day. */
  every: 0 | 1 | 2;
  due: boolean;
  /** When the last one was marked sent (ms). */
  last?: number;
  /** Whole days since the last one, by local date. */
  daysSince?: number;
  /** Ads are off as planned: updates aren't due until they're back. */
  paused?: Plan;
}

export function updateStatus(c: ClientConfig, log: Activity[] | undefined, today: string, plans?: Plan[]): UpdateStatus {
  const every = c.updateEvery ?? 2;
  const last = lastOf(log, "update")?.at;
  const daysSince = last != null ? daysBetween(localDate(last), today) - 1 : undefined;
  // While their ads are off as planned there's nothing to report, so no update is due.
  const paused = planOn(plans, today).off;
  return { every, last, daysSince, due: every > 0 && !paused && (daysSince == null || daysSince >= every), ...(paused ? { paused } : {}) };
}

const WEEKDAY = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/**
 * The update message. `r` is the client's last-7-days report; `log` their activity, newest first.
 * `launchDay` is this week's Friday (YYYY-MM-DD), when new ads go live.
 */
export function updateMessage(r: ClientReport, log: Activity[] | undefined, link: string | null, today: string, launchDay: string): string {
  const c = r.client.currency;
  const name = r.client.contactName?.trim().split(/\s+/)[0];
  const hey = name ? `Hey ${name[0].toUpperCase()}${name.slice(1)}!!` : "Hey!!";
  const lastAt = lastOf(log, "update")?.at;
  const lastDate = lastAt != null ? localDate(lastAt) : null;

  // ---- since when: the last update's day, else the last two days
  const from = lastDate && lastDate < today ? lastDate : addDays(today, -2);
  const gap = daysBetween(from, today) - 1;
  const since = lastDate && lastDate < today ? (gap <= 1 ? "Since yesterday" : gap <= 6 ? `Since ${WEEKDAY(from)}` : `Over the last ${gap} days`) : lastDate === today ? "Today" : "Over the last 2 days";
  const rows = r.daily.filter((d) => d.date > from && d.date <= today);
  const meta = rows.reduce((s, d) => s + d.metaLeads, 0);
  const google = rows.reduce((s, d) => s + d.googleLeads, 0);
  const other = rows.reduce((s, d) => s + d.otherLeads, 0);
  const leads = meta + google + other;
  const running = r.adsRunning.meta || r.adsRunning.google;
  const plan = planOn(r.plans, today);
  const why = (p: Plan) => (p.note ? ` for ${p.note.replace(/^(the|a)\s+/i, "the ")}` : "");

  const lines: string[] = [hey, "Quick update on your ads."];
  if (leads) {
    const parts: [number, string][] = ([[meta, "Facebook"], [google, "Google"], [other, "elsewhere"]] as [number, string][]).filter(([n]) => n > 0);
    const plural = leads === 1 ? "new lead" : "new leads";
    // One source: "5 new leads from Google". Several: "8 new leads (5 from Facebook, 3 from Google)".
    const where = parts.length === 1 ? ` from ${parts[0][1]}` : ` (${parts.map(([n, s]) => `${num(n)} from ${s}`).join(", ")})`;
    lines.push(`${since} you've had ${num(leads)} ${plural}${where}.`);
  } else {
    lines.push(
      plan.off
        ? `Your ads are off${why(plan.off)} as planned${plan.off.until ? `, back on ${backOn(plan.off)}` : ""}.`
        : running
          ? plan.budget
            ? `${since} no new leads have come in.`
            : `${since} no new leads have come in, we're looking into why.`
          : "Your ads are paused at the moment, so no new leads are coming in.",
    );
  }
  if (plan.off && leads) lines.push(`Your ads are off${why(plan.off)} as planned${plan.off.until ? `, back on ${backOn(plan.off)}` : ""}.`);
  if (plan.budget && !plan.off) {
    lines.push(`As planned, we've lowered the spend${why(plan.budget)}${plan.budget.until ? ` until ${backOn(plan.budget)}` : ""}, so fewer leads than usual is expected.`);
  }
  if (r.totals.cpl != null && r.totals.paidLeads >= 3) lines.push(`They're costing about ${money(r.totals.cpl, c)} a lead this week.`);

  // ---- what we did: client-facing lines from the log since the last update (else this week)
  const cutoff = lastAt ?? Date.now() - 7 * 86_400_000;
  const done = [...new Set((log ?? []).filter((a) => a.at > cutoff).map(clientLine).filter((x): x is string => !!x))].slice(0, 4);
  if (done.length) lines.push(`What we've done:\n${done.map((d) => `- ${d}`).join("\n")}`);

  // ---- next
  const launchedThisWeek = (log ?? []).some((a) => a.kind === "launch" && localDate(a.at) >= addDays(launchDay, -4));
  const next: string[] = [];
  // Only while ads are running normally: no new-ads promise during a pause or a planned cut.
  if (running && !plan.off && !plan.budget) {
    if (today > launchDay) next.push("new ads go live on Friday");
    else if (!launchedThisWeek) next.push(today === launchDay ? "new ads go live today" : "new ads go live on Friday");
  }
  if (plan.off?.until) next.push(`your ads go back on ${backOn(plan.off)}`);
  else if (plan.budget?.until) next.push(`back to the full budget on ${backOn(plan.budget)}`);
  next.push("we're keeping an eye on the campaigns every day");
  lines.push(`Next: ${next.join(", and ")}.`);

  // ---- leads still waiting on them
  const w = leadWork(r);
  if (w.waiting > 0 && link) {
    lines.push(`${num(w.waiting)} ${w.waiting === 1 ? "lead is" : "leads are"} still waiting for a call, they're all here:\n${link}`);
  }
  lines.push("Let me know please if you've any questions 🤝");
  return lines.join("\n\n");
}
