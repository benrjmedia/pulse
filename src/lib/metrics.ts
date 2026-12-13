import { daysInMonth, eachDay, localDate, todayLocal } from "./dates";
import { buildDirections } from "./directions";
import { ratio } from "./format";
import type {
  CampaignRow, Channel, ChannelMetrics, ClientConfig, ClientReport, DailyRow, DateRange, Lead, LeadToAction,
  Opportunity, Snapshot, StaleDeal, Totals,
} from "./types";

const HOUR = 3_600_000;
const STALE_DAYS = 14;
const CALL_WINDOW_HOURS = 7 * 24; // older unbooked leads belong in nurture, not today's call list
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
}

function analyse(snap: Snapshot, range: DateRange, now: number): Analysis {
  const leads = snap.ghl.leads.filter((l) => inRange(l.createdAt, range));

  const booked = new Set<string>();
  const showed = new Set<string>();
  for (const a of snap.ghl.appointments) {
    if (!a.contactId || !isActiveAppt(a.status)) continue;
    booked.add(a.contactId);
    if (a.status === "showed") showed.add(a.contactId);
  }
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
    const paid = channel !== "other";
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
      costPerBooking: paid ? ratio(spend, bookedCount) : null,
      roas: paid ? ratio(revenue, spend) : null,
      matchRate: paid ? ratio(chLeads.length, platformLeads) : null,
    };
  });

  const paid = channels.filter((c) => c.channel !== "other");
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
    booked: sum(channels, "booked"),
    bookingRate: ratio(sum(channels, "booked"), leads.length),
    showRate: ratio(s, n),
    won: sum(channels, "won"),
    revenue: sum(channels, "revenue"),
    // Cost metrics only count leads that came from the paid channels.
    cpl: ratio(spend, sum(paid, "ghlLeads")),
    costPerBooking: ratio(spend, sum(paid, "booked")),
    roas: ratio(sum(paid, "revenue"), spend),
  };

  return { leads, booked, showed, revenueByContact, channels, totals };
}

export function buildReport(
  client: ClientConfig,
  range: DateRange,
  prevRange: DateRange,
  cur: Snapshot,
  prev: Snapshot,
): ClientReport {
  const now = Date.now();
  const a = analyse(cur, range, now);
  const before = analyse(prev, prevRange, now);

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
        ghlLeads,
        cplBasis: basis,
        cpl: ratio(c.spend, basis === "ghl" ? ghlLeads : c.platformLeads),
        ctr: ratio(c.clicks, c.impressions),
      });
    }
  }
  campaigns.sort((x, y) => y.spend - x.spend);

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
  const leadsToAction: LeadToAction[] = a.leads
    .filter((l) => !a.booked.has(l.id))
    .map((l) => ({ l, o: oppByContact.get(l.id) }))
    .filter(({ o }) => !o || (o.status === "open" && o.stageIndex <= 1))
    .map(({ l, o }) => ({ ...l, ageHours: (now - Date.parse(l.createdAt)) / HOUR, stage: o?.stage }))
    .filter((l) => l.ageHours >= 1 && l.ageHours <= CALL_WINDOW_HOURS)
    .sort((x, y) => x.ageHours - y.ageHours);

  // ---- real deals (booked/quoted or valued) that haven't moved for STALE_DAYS
  const staleDeals: StaleDeal[] = cur.ghl.opportunities
    .filter((o) => o.status === "open" && (o.value > 0 || o.stageIndex >= 2))
    .map((o) => ({ ...o, daysInStage: (now - Date.parse(o.lastStageChangeAt ?? o.createdAt)) / (24 * HOUR) }))
    .filter((o) => o.daysInStage >= STALE_DAYS)
    .sort((x, y) => y.value - x.value || y.daysInStage - x.daysInStage);

  // ---- appointments that already happened in the range
  const pastAppointments = { showed: 0, noshow: 0, unmarked: 0 };
  for (const ap of cur.ghl.appointments) {
    if (Date.parse(ap.startTime) > now || !inRange(ap.startTime, range)) continue;
    if (ap.status === "showed") pastAppointments.showed++;
    else if (ap.status === "noshow") pastAppointments.noshow++;
    else if (ap.status === "new" || ap.status === "confirmed" || ap.status === "booked") pastAppointments.unmarked++;
  }

  // ---- pacing: average of complete days (today is partial)
  const complete = daily.filter((d) => d.date < today);
  const avgDailySpend = complete.length
    ? complete.reduce((s, d) => s + d.metaSpend + d.googleSpend, 0) / complete.length
    : 0;
  const pacing = complete.length
    ? { avgDailySpend, projectedMonth: avgDailySpend * daysInMonth(today), monthlyBudget: client.targets.monthlyBudget }
    : null;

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
  };
  const directions = buildDirections(base);
  const critical = directions.filter((d) => d.severity === "critical").length;
  const warnings = directions.filter((d) => d.severity === "warning").length;
  const health = critical >= 2 ? "at_risk" : critical === 1 || warnings > 0 ? "attention" : "on_track";
  return { ...base, directions, health };
}
