/**
 * Deterministic sample data so the dashboard works before any API keys are added.
 * Each demo client tells a different story so every kind of direction shows up.
 * Data for a given day is always the same, so ranges and comparisons stay consistent.
 */
import { addDays, daysBetween, eachDay, localDate, todayLocal } from "./dates";
import type {
  AdCampaign, Appointment, Channel, ClientConfig, DailyAdPoint, DateRange, FirstReply, Lead, Opportunity, Platform,
  RepliesData, Snapshot,
} from "./types";

interface DemoCampaign {
  platform: Platform;
  id: string;
  name: string;
  status?: string;
  dailyBudget: number;
  trueCpl: number; // cost per real lead landing in GHL
  inflation: number; // platform-reported leads ÷ real leads
  ctr: number;
  cpm?: number; // Meta
  cpc?: number; // Google
  frequency?: number;
  budgetLostIS?: number;
  rankLostIS?: number;
  impressionShare?: number;
  cplDrift?: number; // CPL worsens by this fraction per day over the last 45 days
}

interface DemoProfile {
  campaigns: DemoCampaign[];
  otherPerDay: number;
  untracked: number; // share of ad leads that reach GHL with no attribution
  bookingRate: number;
  showRate: number;
  markRate: number; // share of past appointments whose outcome gets marked in GHL
  closeRate: number;
  avgDeal: number;
  decisionDays: [number, number]; // days from appointment to won/lost
}

const PROFILES: Record<string, DemoProfile> = {
  "northside-plumbing": {
    campaigns: [
      { platform: "meta", id: "np-m1", name: "Emergency Plumber – Leads – Broad", dailyBudget: 45, trueCpl: 29, inflation: 1.1, ctr: 0.014, cpm: 9, frequency: 1.9 },
      { platform: "meta", id: "np-m2", name: "Boiler Service – Retargeting", dailyBudget: 15, trueCpl: 24, inflation: 1.05, ctr: 0.017, cpm: 13, frequency: 2.6 },
      { platform: "meta", id: "np-m3", name: "Bathroom Refit – Advantage+", dailyBudget: 30, trueCpl: 6000, inflation: 1, ctr: 0.0055, cpm: 8, frequency: 1.6 },
      { platform: "google", id: "np-g1", name: "Brand – Exact", dailyBudget: 12, trueCpl: 9, inflation: 1.15, ctr: 0.18, cpc: 0.9, budgetLostIS: 0.04, rankLostIS: 0.06, impressionShare: 0.9 },
      { platform: "google", id: "np-g2", name: "Emergency Plumber – Search", dailyBudget: 40, trueCpl: 21, inflation: 1.2, ctr: 0.071, cpc: 4.2, budgetLostIS: 0.31, rankLostIS: 0.12, impressionShare: 0.57 },
      { platform: "google", id: "np-g3", name: "PMax – Services", dailyBudget: 22, trueCpl: 61, inflation: 1.9, ctr: 0.012, cpc: 1.6 },
    ],
    otherPerDay: 0.7, untracked: 0.05, bookingRate: 0.27, showRate: 0.82, markRate: 0.9, closeRate: 0.6, avgDeal: 380, decisionDays: [1, 5],
  },
  "bright-smile-dental": {
    campaigns: [
      { platform: "meta", id: "bs-m1", name: "Invisalign – Lead Form", dailyBudget: 70, trueCpl: 39, inflation: 1.75, ctr: 0.012, cpm: 11, frequency: 2.2 },
      { platform: "meta", id: "bs-m2", name: "Teeth Whitening – Offer", dailyBudget: 35, trueCpl: 43, inflation: 1.6, ctr: 0.013, cpm: 10, frequency: 2.4 },
      { platform: "google", id: "bs-g1", name: "Dental Implants – Search", dailyBudget: 55, trueCpl: 50, inflation: 1.1, ctr: 0.052, cpc: 6.5, budgetLostIS: 0.06, rankLostIS: 0.47, impressionShare: 0.47 },
      { platform: "google", id: "bs-g2", name: "Brand – Exact", dailyBudget: 10, trueCpl: 12, inflation: 1.1, ctr: 0.21, cpc: 1.1, budgetLostIS: 0.02, rankLostIS: 0.05, impressionShare: 0.93 },
    ],
    otherPerDay: 1.1, untracked: 0.12, bookingRate: 0.56, showRate: 0.52, markRate: 0.95, closeRate: 0.45, avgDeal: 2400, decisionDays: [2, 9],
  },
  "apex-roofing": {
    campaigns: [
      { platform: "meta", id: "ar-m1", name: "Roof Repairs – Video", dailyBudget: 62, trueCpl: 44, inflation: 1.15, ctr: 0.0062, cpm: 10, frequency: 4.3, cplDrift: 0.012 },
      { platform: "meta", id: "ar-m2", name: "Free Roof Survey – Lead Form", dailyBudget: 35, trueCpl: 47, inflation: 1.2, ctr: 0.011, cpm: 12, frequency: 3.6 },
      { platform: "google", id: "ar-g1", name: "Roofer Near Me – Search", dailyBudget: 48, trueCpl: 38, inflation: 1.15, ctr: 0.064, cpc: 5.1, budgetLostIS: 0.24, rankLostIS: 0.1, impressionShare: 0.66 },
      { platform: "google", id: "ar-g2", name: "Brand – Exact", dailyBudget: 8, trueCpl: 14, inflation: 1.1, ctr: 0.19, cpc: 1.2, budgetLostIS: 0.03, rankLostIS: 0.04, impressionShare: 0.92 },
    ],
    otherPerDay: 0.5, untracked: 0.06, bookingRate: 0.47, showRate: 0.78, markRate: 0.35, closeRate: 0.38, avgDeal: 6500, decisionDays: [6, 45],
  },
};

// ---------- deterministic randomness ----------

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // murmur3 finaliser: similar strings (consecutive dates) must give unrelated seeds
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function rng(seed: string): () => number {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(lambda: number, r: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L && k < 200);
  return k - 1;
}

const FIRST = ["James", "Sophie", "Oliver", "Amelia", "Harry", "Isla", "Jack", "Emily", "George", "Grace", "Noah", "Chloe", "Leo", "Ella", "Charlie", "Mia", "Thomas", "Lily", "Oscar", "Freya", "Daniel", "Ruby", "Sam", "Hannah", "Ben", "Zara", "Ryan", "Megan", "Adam", "Priya"];
const LAST = ["Smith", "Jones", "Taylor", "Brown", "Williams", "Wilson", "Johnson", "Davies", "Patel", "Wright", "Walker", "Evans", "Thomas", "Roberts", "Green", "Hall", "Wood", "Hughes", "Clarke", "Khan", "Lewis", "Edwards", "Turner", "Hill", "Moore"];
const OTHER_SOURCES = ["Organic search", "Direct", "Google Business Profile", "Referral", "Website chat"];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---------- generation ----------

interface DayAds {
  campaign: DemoCampaign;
  spend: number;
  platformLeads: number;
  leads: Lead[];
}

function dayFraction(date: string, now: Date): number {
  if (date !== localDate(now)) return 1;
  const h = now.getUTCHours() + now.getUTCMinutes() / 60;
  return Math.max(0.05, Math.min(1, h / 24));
}

function makeLead(id: string, date: string, now: Date, channel: Channel, sourceLabel: string, campaignRef?: string): Lead {
  const r = rng(id);
  let hour = 7 + Math.floor(r() * 15);
  const minute = Math.floor(r() * 60);
  if (date === localDate(now)) hour = Math.min(hour, Math.max(0, now.getUTCHours() - 1));
  const first = FIRST[Math.floor(r() * FIRST.length)];
  const last = LAST[Math.floor(r() * LAST.length)];
  const phone = "07" + String(Math.floor(100000000 + r() * 899999999)).replace(/(\d{3})(\d{6})/, "$1 $2");
  return {
    id,
    name: `${first} ${last}`,
    phone,
    email: `${first}.${last}${Math.floor(r() * 90)}@example.com`.toLowerCase(),
    createdAt: `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
    channel,
    sourceLabel,
    campaignRef,
  };
}

function generateDay(slug: string, p: DemoProfile, date: string, now: Date): { ads: DayAds[]; other: Lead[] } {
  const today = localDate(now);
  const daysAgo = daysBetween(date, today) - 1;
  const frac = dayFraction(date, now);
  const weekday = new Date(date + "T12:00:00Z").getUTCDay();
  const weekendFactor = weekday === 0 || weekday === 6 ? 0.85 : 1;

  const ads = p.campaigns.map((c) => {
    const r = rng(`${slug}|${c.id}|${date}`);
    const spend = c.dailyBudget * (0.82 + 0.3 * r()) * weekendFactor * frac;
    const drift = c.cplDrift ? 1 + c.cplDrift * Math.max(0, 45 - daysAgo) : 1;
    const real = poisson(spend / (c.trueCpl * drift), r);
    const platformLeads = Math.max(real, Math.round(real * c.inflation + (r() - 0.5)));
    const leads: Lead[] = [];
    for (let i = 0; i < real; i++) {
      const id = `${c.id}-${date}-${i}`;
      const lr = rng(id + "|attr");
      if (lr() < p.untracked) {
        leads.push(makeLead(id, date, now, "other", "Unknown"));
      } else {
        const label = c.platform === "google" ? "google / cpc" : c.name.includes("Lead Form") ? "Facebook Lead Form" : "facebook / paid";
        leads.push(makeLead(id, date, now, c.platform, label, lr() < 0.92 ? c.id : undefined));
      }
    }
    return { campaign: c, spend, platformLeads, leads };
  });

  const r = rng(`${slug}|other|${date}`);
  const otherCount = poisson(p.otherPerDay * frac, r);
  const other = Array.from({ length: otherCount }, (_, i) =>
    makeLead(`${slug}-o-${date}-${i}`, date, now, "other", OTHER_SOURCES[Math.floor(r() * OTHER_SOURCES.length)]),
  );
  return { ads, other };
}

const STAGES = ["New Lead", "Contacted", "Appointment Booked", "Quote Sent", "Closed"];

function outcomes(lead: Lead, p: DemoProfile, now: number): { appt?: Appointment; opp: Opportunity } {
  const r = rng(lead.id + "|outcome");
  const created = Date.parse(lead.createdAt);
  const ageH = (now - created) / HOUR;
  const iso = (t: number) => new Date(t).toISOString();
  const base = { id: `opp-${lead.id}`, contactId: lead.id, name: lead.name, pipeline: "Sales Pipeline", createdAt: lead.createdAt };
  const value = Math.round((p.avgDeal * (0.5 + r())) / 10) * 10;

  const bookedAt = created + (0.2 + r() * 30) * HOUR;
  const wantsBooking = r() < p.bookingRate;
  if (!wantsBooking || bookedAt > now) {
    const lost = ageH > 24 * 12 && r() < 0.8;
    const contacted = ageH > 6 && r() < 0.6;
    const stageIndex = lost || contacted ? 1 : 0;
    return {
      opp: {
        ...base,
        status: lost ? "lost" : "open",
        value: 0,
        stage: STAGES[stageIndex],
        stageIndex,
        lastStageChangeAt: iso(created + (stageIndex ? 4 * HOUR : 0)),
        lastStatusChangeAt: lost ? iso(created + 10 * DAY) : undefined,
      },
    };
  }

  const startDay = new Date(bookedAt + (1 + Math.floor(r() * 6)) * DAY);
  startDay.setUTCHours(9 + Math.floor(r() * 8), r() < 0.5 ? 0 : 30, 0, 0);
  const start = startDay.getTime();
  const showed = r() < p.showRate;
  const cancelled = r() < 0.06;
  let status: string;
  if (start > now) status = r() < 0.6 ? "confirmed" : "new";
  else if (cancelled) status = "cancelled";
  else if (r() < p.markRate) status = showed ? "showed" : "noshow";
  else status = "confirmed";
  const appt: Appointment = { id: `appt-${lead.id}`, contactId: lead.id, startTime: iso(start), status };

  if (start > now || cancelled || !showed) {
    const lost = start <= now && r() < 0.75;
    return {
      appt,
      opp: { ...base, status: lost ? "lost" : "open", value, stage: STAGES[2], stageIndex: 2, lastStageChangeAt: iso(bookedAt), lastStatusChangeAt: lost ? iso(start + 2 * DAY) : undefined },
    };
  }

  const quoteAt = start + DAY;
  const [minD, maxD] = p.decisionDays;
  const decisionAt = start + (minD + r() * (maxD - minD)) * DAY;
  if (decisionAt <= now) {
    const won = r() < p.closeRate;
    return {
      appt,
      opp: { ...base, status: won ? "won" : "lost", value, stage: STAGES[4], stageIndex: 4, lastStageChangeAt: iso(decisionAt), lastStatusChangeAt: iso(decisionAt) },
    };
  }
  return {
    appt,
    opp: { ...base, status: "open", value, stage: STAGES[3], stageIndex: 3, lastStageChangeAt: iso(Math.min(quoteAt, now)) },
  };
}

export function isDemoClient(slug: string): boolean {
  return slug in PROFILES;
}

/** First replies for the last 7 days: mostly instant (an AI agent), some slow, a few missed. */
function demoReplies(slug: string, leads: Lead[], nowMs: number, status: { state: "demo"; message: string }): RepliesData {
  const since = nowMs - 7 * 86_400_000;
  const slowness = slug === "northside-plumbing" ? 0.35 : slug === "apex-roofing" ? 0.2 : 0.08;
  const byContact: Record<string, FirstReply> = {};
  for (const l of leads) {
    const created = Date.parse(l.createdAt);
    if (created < since) continue;
    const r = rng(l.id + "|reply");
    const roll = r();
    const mins = roll < slowness * 0.3 ? null : roll < slowness ? 20 + r() * 300 : 0.3 + r() * 3;
    const firstAt = mins == null ? null : created + mins * 60_000;
    if (firstAt == null || firstAt > nowMs) continue;
    const teamMins = r() < 0.6 ? mins! + 10 + r() * 240 : null;
    const teamAt = teamMins == null ? null : created + teamMins * 60_000;
    byContact[l.id] = {
      first: new Date(firstAt).toISOString(),
      team: teamAt != null && teamAt <= nowMs ? new Date(teamAt).toISOString() : undefined,
    };
  }
  return { since: new Date(since).toISOString(), byContact, status };
}

export function demoSnapshot(client: ClientConfig, range: DateRange): Snapshot {
  const p = PROFILES[client.slug] ?? PROFILES["northside-plumbing"];
  const now = new Date();
  const nowMs = now.getTime();
  const today = todayLocal();
  const demo = { state: "demo" as const, message: "Sample data" };

  // Ads + leads for the selected range.
  const totals = new Map<string, { spend: number; leads: number }>();
  const daily: DailyAdPoint[] = [];
  const leads: Lead[] = [];
  for (const date of eachDay(range.since, range.until)) {
    if (date > today) break;
    const { ads, other } = generateDay(client.slug, p, date, now);
    const perPlatform: Record<Platform, DailyAdPoint> = {
      meta: { date, platform: "meta", spend: 0, platformLeads: 0 },
      google: { date, platform: "google", spend: 0, platformLeads: 0 },
    };
    for (const a of ads) {
      const t = totals.get(a.campaign.id) ?? { spend: 0, leads: 0 };
      t.spend += a.spend;
      t.leads += a.platformLeads;
      totals.set(a.campaign.id, t);
      perPlatform[a.campaign.platform].spend += a.spend;
      perPlatform[a.campaign.platform].platformLeads += a.platformLeads;
      leads.push(...a.leads);
    }
    leads.push(...other);
    daily.push(perPlatform.meta, perPlatform.google);
  }

  const campaigns: AdCampaign[] = p.campaigns.map((c) => {
    const t = totals.get(c.id) ?? { spend: 0, leads: 0 };
    const impressions = c.platform === "meta" ? (t.spend / (c.cpm ?? 10)) * 1000 : t.spend / (c.cpc ?? 3) / c.ctr;
    const clicks = c.platform === "meta" ? impressions * c.ctr : t.spend / (c.cpc ?? 3);
    return {
      platform: c.platform,
      id: c.id,
      name: c.name,
      status: c.status ?? (c.platform === "meta" ? "ACTIVE" : "ENABLED"),
      dailyBudget: c.dailyBudget,
      spend: Math.round(t.spend * 100) / 100,
      impressions: Math.round(impressions),
      clicks: Math.round(clicks),
      platformLeads: t.leads,
      frequency: c.frequency ? Math.round(c.frequency * (0.75 + 0.25 * Math.min(1, range.days / 30)) * 100) / 100 : undefined,
      searchImpressionShare: c.impressionShare,
      budgetLostIS: c.budgetLostIS,
      rankLostIS: c.rankLostIS,
    };
  });

  // Pipeline + appointments come from ~120 days of history, like a real CRM.
  const historyStart = addDays(today, -119);
  const apptFrom = Date.parse(addDays(range.since, -1) + "T00:00:00Z");
  const apptTo = Date.parse(addDays(range.until, 45) + "T23:59:59Z");
  const opportunities: Opportunity[] = [];
  const appointments: Appointment[] = [];
  for (const date of eachDay(historyStart, today)) {
    const { ads, other } = generateDay(client.slug, p, date, now);
    for (const lead of [...ads.flatMap((a) => a.leads), ...other]) {
      const o = outcomes(lead, p, nowMs);
      opportunities.push(o.opp);
      if (o.appt) {
        const t = Date.parse(o.appt.startTime);
        if (t >= apptFrom && t <= apptTo) appointments.push(o.appt);
      }
    }
  }
  // Leads older than the history window still need outcomes for "last month"-style ranges.
  if (range.since < historyStart) {
    for (const lead of leads) {
      if (lead.createdAt.slice(0, 10) >= historyStart) continue;
      const o = outcomes(lead, p, nowMs);
      opportunities.push(o.opp);
      if (o.appt) appointments.push(o.appt);
    }
  }

  return {
    meta: { campaigns: campaigns.filter((c) => c.platform === "meta"), daily: daily.filter((d) => d.platform === "meta"), status: demo },
    google: { campaigns: campaigns.filter((c) => c.platform === "google"), daily: daily.filter((d) => d.platform === "google"), status: demo },
    ghl: { leads, opportunities, appointments, pipelines: [{ name: "Sales Pipeline", stages: STAGES }], status: demo },
    replies: demoReplies(client.slug, leads, nowMs, demo),
  };
}
