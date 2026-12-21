import { cleanDeals, closedStage } from "./deals";
import { budgetShare, type Plan } from "./plans-shared";
import { addDays, daysInMonth, eachDay, localDate, todayLocal } from "./dates";
import { buildDirections } from "./directions";
import { ratio } from "./format";
import type {
  CampaignRow, Channel, ChannelMetrics, ClientConfig, ClientReport, DailyRow, DateRange, Lead, LeadToAction,
  Opportunity, RepliesData, Snapshot, SpeedToLead, StaleDeal, Totals,
} from "./types";

const HOUR = 3_600_000;
const STALE_DAYS = 14;
const OLD_DEAL_DAYS = 90; // open deals older than this are clutter to clean up, not live deals
/**
 * Lead handling (call list, reply speed, bumping clients) always covers the same days as the
 * "Last 7 days" range: today and the 6 days before. Every report uses this window, so the digest,
 * the directions and the pages give the same numbers. Older unbooked leads belong in nurture.
 */
export const LEAD_WINDOW_DAYS = 7;
export function leadWindowStart(today = todayLocal()): string {
  return addDays(today, -(LEAD_WINDOW_DAYS - 1));
}
const CHANNELS: Channel[] = ["meta", "google", "other"];

const norm = (s?: string) => (s ?? "").trim().toLowerCase();
const inRange = (iso: string, r: DateRange) => {
  const d = localDate(iso);
  return d >= r.since && d <= r.until;
};
const isActiveAppt = (status: string) => status !== "cancelled" && status !== "invalid";

interface Analysis {
  leads: Lead[];
  booked: Set<string>;
  showed: Set<string>;
  revenueByContact: Map<string, number>;
  channels: ChannelMetrics[];
  totals: Totals;
  bookingTracked: boolean;
  booking: Booking;
}

type Booking = ClientReport["booking"];

const hasData = (state: string) => state === "live" || state === "demo";

// Campaign statuses that mean "switched on". Anything else (PAUSED, ARCHIVED, ...) is off.
const ON_STATUSES = new Set(["ACTIVE", "IN_PROCESS", "WITH_ISSUES", "ENABLED"]);

/**
 * Running = switched on and, when recent spend is known, spent in the last few days. A campaign
 * left on with nothing delivering (ad sets ended, ads rejected, billing) isn't running either.
 */
function isRunning(c: { platform: "meta" | "google"; id: string; status: string }, recent: Snapshot["recent"]): boolean {
  if (!ON_STATUSES.has(String(c.status).toUpperCase())) return false;
  const spent = recent?.[c.platform];
  return spent ? (spent[c.id] ?? 0) > 0 : true;
}

/**
 * How "booked" is measured: a pipeline stage when the client has one set and it exists
 * in GHL, otherwise GHL calendar appointments.
 */
export function bookingRule(client: ClientConfig, snap: Snapshot): Booking & { stageIndex?: number } {
  const want = client.bookedStage;
  if (!want) return { mode: "calendar" };
  if (!hasData(snap.ghl.status.state)) return { mode: "stage", stage: want.stage };
  const pipeline = snap.ghl.pipelines.find((p) => norm(p.name) === norm(want.pipeline));
  const stageIndex = pipeline ? pipeline.stages.findIndex((s) => norm(s) === norm(want.stage)) : -1;
  if (!pipeline || stageIndex < 0) {
    return {
      mode: "calendar",
      problem: `The "${want.stage}" stage${pipeline ? "" : ` in "${want.pipeline}"`} isn't in GHL any more, so booked is counted from calendar appointments.`,
    };
  }
  return { mode: "stage", stage: pipeline.stages[stageIndex], stageIndex };
}

function analyse(client: ClientConfig, snap: Snapshot, range: DateRange, now: number): Analysis {
  const leads = snap.ghl.leads.filter((l) => inRange(l.createdAt, range));
  const rule = bookingRule(client, snap);

  const booked = new Set<string>();
  const showed = new Set<string>();
  for (const a of snap.ghl.appointments) {
    if (!a.contactId || !isActiveAppt(a.status)) continue;
    if (rule.mode === "calendar") booked.add(a.contactId);
    if (a.status === "showed") showed.add(a.contactId);
  }
  if (rule.mode === "stage" && rule.stageIndex != null) {
    // Reached the stage, or further, in that pipeline (a deal lost after the visit, with its status
    // set to lost, still counts). A deal sitting in a "Lost" or "Not Qualified" stage doesn't: those
    // stages usually come last in the pipeline, so its position says nothing about a booking.
    const pipeline = norm(client.bookedStage!.pipeline);
    for (const o of snap.ghl.opportunities) {
      const reached = o.stageIndex >= rule.stageIndex && closedStage(o.stage) !== "lost";
      if (o.contactId && norm(o.pipeline) === pipeline && (reached || o.status === "won")) {
        booked.add(o.contactId);
      }
    }
  }
  // Booking numbers only mean something if there's a way to see bookings in GHL.
  const bookingTracked =
    rule.mode === "stage" || !hasData(snap.ghl.status.state) || snap.ghl.appointments.length > 0;

  const revenueByContact = new Map<string, number>();
  for (const o of snap.ghl.opportunities) {
    if (o.status === "won" && o.contactId) {
      revenueByContact.set(o.contactId, (revenueByContact.get(o.contactId) ?? 0) + o.value);
    }
  }

  const channels: ChannelMetrics[] = CHANNELS.map((channel) => {
    const camps = channel === "other" ? [] : snap[channel].campaigns;
    const spend = camps.reduce((s, c) => s + c.spend, 0);
    const platformLeads = camps.reduce((s, c) => s + c.platformLeads, 0);
    const chLeads = leads.filter((l) => l.channel === channel);
    const won = chLeads.filter((l) => revenueByContact.has(l.id));
    const revenue = won.reduce((s, l) => s + (revenueByContact.get(l.id) ?? 0), 0);
    const bookedCount = chLeads.filter((l) => booked.has(l.id)).length;
    // Cost metrics need the channel's spend: skip them if its ad account isn't connected or is failing.
    const paid = channel !== "other" && hasData(snap[channel].status.state);
    return {
      channel,
      spend,
      impressions: camps.reduce((s, c) => s + c.impressions, 0),
      clicks: camps.reduce((s, c) => s + c.clicks, 0),
      platformLeads,
      ghlLeads: chLeads.length,
      booked: bookedCount,
      showed: chLeads.filter((l) => showed.has(l.id)).length,
      won: won.length,
      revenue,
      cpl: paid ? ratio(spend, chLeads.length) : null,
      costPerBooking: paid && bookingTracked ? ratio(spend, bookedCount) : null,
      roas: paid && revenue > 0 ? ratio(revenue, spend) : null,
      matchRate: paid ? ratio(chLeads.length, platformLeads) : null,
    };
  });

  const paid = channels.filter((c) => c.channel !== "other" && hasData(snap[c.channel].status.state));
  const sum = (arr: ChannelMetrics[], k: keyof ChannelMetrics) => arr.reduce((s, c) => s + (c[k] as number), 0);
  const spend = sum(paid, "spend");

  // Show rate: appointments that already happened inside the range and were marked.
  let s = 0;
  let n = 0;
  for (const a of snap.ghl.appointments) {
    const t = Date.parse(a.startTime);
    if (t > now || !inRange(a.startTime, range)) continue;
    if (a.status === "showed") s++;
    if (a.status === "showed" || a.status === "noshow") n++;
  }

  const totals: Totals = {
    spend,
    platformLeads: sum(paid, "platformLeads"),
    ghlLeads: leads.length,
    paidLeads: sum(paid, "ghlLeads"),
    booked: sum(channels, "booked"),
    bookingRate: bookingTracked ? ratio(sum(channels, "booked"), leads.length) : null,
    showRate: ratio(s, n),
    won: sum(channels, "won"),
    revenue: sum(channels, "revenue"),
    // Cost metrics only count leads that came from the paid channels.
    cpl: ratio(spend, sum(paid, "ghlLeads")),
    costPerBooking: bookingTracked ? ratio(spend, sum(paid, "booked")) : null,
    paidRevenue: sum(paid, "revenue"),
    // €0 of paid revenue usually means wins aren't valued in GHL yet, not a 0× return: show "–".
    roas: sum(paid, "revenue") > 0 ? ratio(sum(paid, "revenue"), spend) : null,
  };

  return { leads, booked, showed, revenueByContact, channels, totals, bookingTracked, booking: { mode: rule.mode, stage: rule.stage, problem: rule.problem } };
}

function oldest(statuses: { fetchedAt?: number }[]): number | undefined {
  const t = statuses.map((x) => x.fetchedAt).filter((x): x is number => x != null);
  return t.length ? Math.min(...t) : undefined;
}

const SETTLE_MINUTES = 15; // a lead younger than this hasn't had a fair chance of a reply yet

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Minutes from lead to first reply; null if none yet; undefined if outside the measured window. */
function replyMinutes(l: Lead, replies: RepliesData | undefined): number | null | undefined {
  if (!replies || !hasData(replies.status.state)) return undefined;
  const created = Date.parse(l.createdAt);
  if (created < Date.parse(replies.since)) return undefined;
  const first = replies.byContact[l.id]?.first;
  return first ? Math.max(0, (Date.parse(first) - created) / 60_000) : null;
}

function speedToLead(leads: Lead[], replies: RepliesData | undefined, now: number, range: DateRange): SpeedToLead | null {
  if (!replies || !hasData(replies.status.state)) return null;
  // Only leads inside the measured message window, the selected range and the lead window.
  const windowStart = leadWindowStart();
  const from = range.since > windowStart ? range.since : windowStart;
  const since = Math.max(Date.parse(replies.since), Date.parse(`${from}T00:00:00Z`));
  const judged = leads.filter((l) => {
    const t = Date.parse(l.createdAt);
    return t >= Date.parse(replies.since) && localDate(l.createdAt) >= from && now - t >= SETTLE_MINUTES * 60_000;
  });
  if (!judged.length) return null;
  const mins = judged.map((l) => replyMinutes(l, replies)).filter((m): m is number => m != null);
  return {
    since: new Date(since).toISOString(),
    leads: judged.length,
    replied: mins.length,
    noReply: judged.length - mins.length,
    medianMins: median(mins),
    within5: ratio(mins.filter((m) => m <= 5).length, judged.length),
    teamTouched: ratio(judged.filter((l) => replies.byContact[l.id]?.team).length, judged.length),
    outbound: replies.outbound ?? [],
    buckets: [
      { key: "5m", label: "Under 5 min", count: mins.filter((m) => m <= 5).length },
      { key: "1h", label: "5 – 60 min", count: mins.filter((m) => m > 5 && m <= 60).length },
      { key: "24h", label: "1 – 24 hours", count: mins.filter((m) => m > 60 && m <= 1440).length },
      { key: "later", label: "Over a day", count: mins.filter((m) => m > 1440).length },
      { key: "none", label: "No reply", count: judged.length - mins.length },
    ],
  };
}

export function buildReport(
  client: ClientConfig,
  range: DateRange,
  prevRange: DateRange,
  curRaw: Snapshot,
  prevRaw: Snapshot,
  plans: Plan[] = [],
): ClientReport {
  const now = Date.now();
  // Archive pipelines out; deals in a "Won" / "Lost" / "Not qualified" stage count as closed.
  const cur = cleanDeals(client, curRaw);
  const prev = cleanDeals(client, prevRaw);
  const a = analyse(client, cur, range, now);
  const before = analyse(client, prev, prevRange, now);

  // ---- campaigns, matched to GHL leads by utm_campaign / campaign id or name
  const coverage: Record<"meta" | "google", number | null> = { meta: null, google: null };
  const campaigns: CampaignRow[] = [];
  for (const platform of ["meta", "google"] as const) {
    const chLeads = a.leads.filter((l) => l.channel === platform);
    const rows = cur[platform].campaigns;
    const counts = new Map<string, number>();
    let matched = 0;
    for (const l of chLeads) {
      const ref = norm(l.campaignRef);
      if (!ref) continue;
      const hit = rows.find((c) => norm(c.id) === ref || norm(c.name) === ref);
      if (hit) {
        counts.set(hit.id, (counts.get(hit.id) ?? 0) + 1);
        matched++;
      }
    }
    coverage[platform] = chLeads.length ? matched / chLeads.length : null;
    const basis = (coverage[platform] ?? 0) >= 0.6 ? "ghl" : "platform";
    for (const c of rows) {
      const ghlLeads = counts.get(c.id) ?? 0;
      campaigns.push({
        ...c,
        running: isRunning(c, cur.recent),
        ghlLeads,
        cplBasis: basis,
        cpl: ratio(c.spend, basis === "ghl" ? ghlLeads : c.platformLeads),
        ctr: ratio(c.clicks, c.impressions),
      });
    }
  }
  // Running campaigns first, biggest spend first.
  campaigns.sort((x, y) => Number(y.running) - Number(x.running) || y.spend - x.spend);
  const adsRunning = { meta: false, google: false };
  for (const p of ["meta", "google"] as const) {
    const spent = cur.recent?.[p];
    // A campaign can be running without spend in this period yet (launched today).
    adsRunning[p] = campaigns.some((c) => c.platform === p && c.running) ||
      (spent ? Object.entries(spent).some(([id, v]) => v > 0 && !campaigns.some((c) => c.platform === p && c.id === id && !c.running)) : false);
  }

  // ---- daily trend
  const today = todayLocal();
  const daily: DailyRow[] = eachDay(range.since, range.until <= today ? range.until : today).map((date) => ({
    date,
    metaSpend: 0,
    googleSpend: 0,
    metaLeads: 0,
    googleLeads: 0,
    otherLeads: 0,
  }));
  const byDate = new Map(daily.map((d) => [d.date, d]));
  for (const p of [...cur.meta.daily, ...cur.google.daily]) {
    const row = byDate.get(p.date);
    if (row) row[p.platform === "meta" ? "metaSpend" : "googleSpend"] += p.spend;
  }
  for (const l of a.leads) {
    const row = byDate.get(localDate(l.createdAt));
    if (row) row[`${l.channel}Leads` as "metaLeads" | "googleLeads" | "otherLeads"]++;
  }

  // ---- latest opportunity per contact
  const oppByContact = new Map<string, Opportunity>();
  for (const o of cur.ghl.opportunities) {
    if (!o.contactId) continue;
    const prevOpp = oppByContact.get(o.contactId);
    if (!prevOpp || o.createdAt > prevOpp.createdAt) oppByContact.set(o.contactId, o);
  }

  // ---- leads that need a call: no appointment and still at the start of the pipeline
  const windowStart = leadWindowStart();
  const leadsToAction: LeadToAction[] = a.leads
    .filter((l) => !a.booked.has(l.id))
    .map((l) => ({ l, o: oppByContact.get(l.id) }))
    .filter(({ o }) => !o || (o.status === "open" && o.stageIndex <= 1))
    .map(({ l, o }) => ({
      ...l,
      ageHours: (now - Date.parse(l.createdAt)) / HOUR,
      stage: o?.stage,
      firstReplyMins: replyMinutes(l, cur.replies),
    }))
    .filter((l) => l.ageHours >= 1 && localDate(l.createdAt) >= windowStart)
    // nobody has replied at all: those go first, then newest first
    .sort((x, y) => Number(x.firstReplyMins !== null) - Number(y.firstReplyMins !== null) || x.ageHours - y.ageHours);

  // ---- live deals that have stalled: in play (past the first stage, or at the booked stage
  // or later), created in the last OLD_DEAL_DAYS, and no stage change for STALE_DAYS. A value alone doesn't make
  // a deal live: many accounts put a default value on every new lead.
  const DAY = 24 * HOUR;
  const openDeals = cur.ghl.opportunities.filter((o) => o.status === "open");
  const isOld = (o: Opportunity) => now - Date.parse(o.createdAt) > OLD_DEAL_DAYS * DAY;
  // With a "counts as booked" stage, only deals that got that far count: earlier stages are
  // often filled automatically (e.g. "Contacted") and would bury the real deals.
  const rule = bookingRule(client, cur);
  const bookedPipeline = rule.mode === "stage" && rule.stageIndex != null ? norm(client.bookedStage?.pipeline) : null;
  const inPlay = (o: Opportunity) =>
    bookedPipeline != null ? norm(o.pipeline) === bookedPipeline && o.stageIndex >= rule.stageIndex! : o.stageIndex >= 1;
  const staleDeals: StaleDeal[] = openDeals
    .filter((o) => inPlay(o) && !isOld(o))
    .map((o) => ({ ...o, daysInStage: (now - Date.parse(o.lastStageChangeAt ?? o.createdAt)) / DAY }))
    .filter((o) => o.daysInStage >= STALE_DAYS)
    .sort((x, y) => y.value - x.value || y.daysInStage - x.daysInStage);
  const old = openDeals.filter(isOld);
  const oldOpenDeals = { count: old.length, value: old.reduce((s, o) => s + o.value, 0) };

  // ---- appointments that already happened in the range
  const pastAppointments = { showed: 0, noshow: 0, unmarked: 0 };
  for (const ap of cur.ghl.appointments) {
    if (Date.parse(ap.startTime) > now || !inRange(ap.startTime, range)) continue;
    if (ap.status === "showed") pastAppointments.showed++;
    else if (ap.status === "noshow") pastAppointments.noshow++;
    else if (ap.status === "new" || ap.status === "confirmed" || ap.status === "booked") pastAppointments.unmarked++;
  }

  // ---- pacing: this month's spend so far plus the current daily rate for the days left.
  // The rate is the last 7 complete days (today is partial); with nothing running it's zero.
  const monthStart = today.slice(0, 8) + "01";
  const complete = daily.filter((d) => d.date < today);
  const spendOf = (d: DailyRow) => d.metaSpend + d.googleSpend;
  const lastWeek = complete.slice(-7);
  const anyRunning = adsRunning.meta || adsRunning.google;
  const rate = !anyRunning ? 0 : lastWeek.length ? lastWeek.reduce((s, d) => s + spendOf(d), 0) / lastWeek.length : 0;
  const reachesNow = range.until >= addDays(today, -1);
  const coversMonth = range.since <= monthStart;
  let pacing: ClientReport["pacing"] = null;
  if (reachesNow && complete.length) {
    const dim = daysInMonth(today);
    const doneThisMonth = complete.filter((d) => d.date >= monthStart);
    const spentSoFar = coversMonth ? doneThisMonth.reduce((s, d) => s + spendOf(d), 0) : null;
    // Planned changes: scale the recent rate to the planned share for each day left, and plan the
    // month's budget day by day (ads off = 0, budget at 20% = a fifth).
    const share = (d: string) => budgetShare(plans, d);
    const monthEnd = addDays(monthStart, dim - 1);
    const left = eachDay(addDays(monthStart, doneThisMonth.length), monthEnd);
    const recentShare = lastWeek.length ? lastWeek.reduce((s, d) => s + share(d.date), 0) / lastWeek.length : 1;
    const budget = client.targets.monthlyBudget;
    const dayRate = (d: string) => (recentShare > 0 ? (rate * share(d)) / recentShare : budget ? (budget / dim) * share(d) : 0);
    const planned = plans.length > 0;
    const rest = planned ? left.reduce((s, d) => s + dayRate(d), 0) : rate * left.length;
    const projectedMonth = spentSoFar != null ? spentSoFar + rest : planned ? eachDay(monthStart, monthEnd).reduce((s, d) => s + dayRate(d), 0) : rate * dim;
    const plannedBudget = budget && planned ? eachDay(monthStart, monthEnd).reduce((s, d) => s + (budget / dim) * share(d), 0) : undefined;
    pacing = { avgDailySpend: rate, projectedMonth, spentSoFar, monthlyBudget: budget, ...(plannedBudget != null && Math.abs(plannedBudget - budget!) > 0.5 ? { plannedBudget } : {}) };
  }

  const base = {
    client,
    range,
    prevRange,
    sources: { meta: cur.meta.status, google: cur.google.status, ghl: cur.ghl.status },
    totals: a.totals,
    prevTotals: before.totals,
    channels: a.channels,
    campaigns,
    daily,
    leadsToAction,
    staleDeals,
    pastAppointments,
    attributionCoverage: coverage,
    unattributedLeads: a.leads.filter((l) => l.channel === "other" && l.sourceLabel === "Unknown").length,
    pacing,
    adsRunning,
    bookingTracked: a.bookingTracked,
    booking: a.booking,
    oldOpenDeals,
    fetchedAt: oldest([cur.meta.status, cur.google.status, cur.ghl.status, prev.meta.status, prev.google.status, prev.ghl.status]),
    speed: speedToLead(a.leads, cur.replies, now, range),
    speedStatus: cur.replies?.status ?? { state: "off" as const },
    plans,
  };
  const directions = buildDirections(base);
  const critical = directions.filter((d) => d.severity === "critical").length;
  const warnings = directions.filter((d) => d.severity === "warning").length;
  const health = critical >= 2 ? "at_risk" : critical === 1 || warnings > 0 ? "attention" : "on_track";
  return { ...base, directions, health };
}
