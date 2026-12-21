/**
 * Everything the Today page shows, in one place, so the overview's Today strip gives the same counts.
 * To-dos and ad calls use the morning email's range (last 30 days); client updates use the last 7 days.
 */
import "server-only";
import { getActivity, isThisWeek, launchDay } from "./activity";
import { lastOf } from "./activity-shared";
import { getAllReports } from "./data";
import { todayLocal } from "./dates";
import { DIGEST_RANGE } from "./digest";
import { planOn } from "./plans-shared";
import { byPriority, mergeConnectionErrors } from "./priorities";
import { reportUrl } from "./share";
import { adCalls, tiredCampaigns } from "./today";
import { todoFor } from "./todo-shared";
import { getTodos } from "./todos";
import { updateMessage, updateStatus } from "./updates";

/** Campaign directions are shown in the ads list, so the to-do list leaves them out. */
export const CAMPAIGN_DIRECTION = /^(zero|highcpl|scale|fatigue|ctr|rank)-/;

export async function getToday(fresh = false) {
  const today = todayLocal();
  const friday = launchDay(today);
  const now = Date.now();
  const [reports, week, todos, activity] = await Promise.all([getAllReports(DIGEST_RANGE, fresh), getAllReports("7d", fresh), getTodos(), getActivity()]);
  const weekBySlug = new Map(week.map((r) => [r.client.slug, r]));
  const open = <T extends { d?: Parameters<typeof todoFor>[1] }>(x: T) => !!x.d && !todoFor(todos, x.d, now).hidden;

  const directions = mergeConnectionErrors(reports.flatMap((r) => r.directions))
    .filter((d) => d.severity !== "info" && !CAMPAIGN_DIRECTION.test(d.id))
    .sort(byPriority);
  const openTodos = directions.filter((d) => !todoFor(todos, d, now).hidden);

  const calls = adCalls(reports);
  const toDecide = calls.filter(open);

  const updates = await Promise.all(
    reports.map(async (r) => {
      const log = activity[r.client.slug];
      const status = updateStatus(r.client, log, today, r.plans);
      const link = await reportUrl(r.client).catch(() => null);
      return { r, status, sentToday: status.daysSince === 0, message: updateMessage(weekBySlug.get(r.client.slug) ?? r, log, link, today, friday) };
    }),
  );
  updates.sort((a, b) => Number(b.status.due) - Number(a.status.due) || a.r.client.name.localeCompare(b.r.client.name));
  const due = updates.filter((u) => u.status.due);

  const launches = reports
    .filter((r) => r.client.metaAdAccountId || r.client.googleAdsCustomerId || r.client.demo)
    .map((r) => {
      const last = lastOf(activity[r.client.slug], "launch")?.at;
      const running = r.adsRunning.meta || r.adsRunning.google;
      // A planned change (ads off, lower budget) takes the client out of this Friday's launches.
      const plan = planOn(r.plans, today);
      const planned = plan.off ?? plan.budget;
      return { r, last, running, planned, launched: last != null && isThisWeek(last, today), tired: tiredCampaigns(r) };
    })
    // Still to launch first (most tired campaigns first), then launched, then clients with no ads running.
    .sort((a, b) => Number(b.running && !b.planned) - Number(a.running && !a.planned) || Number(a.launched) - Number(b.launched) || b.tired.length - a.tired.length);
  // A client whose ads are all off has nothing to launch on Friday.
  const toLaunch = launches.filter((l) => l.running && !l.planned && !l.launched);

  return { today, friday, isFriday: today === friday, afterFriday: today > friday, now, todos, directions, openTodos, calls, toDecide, updates, due, launches, toLaunch };
}

export type TodayData = Awaited<ReturnType<typeof getToday>>;
