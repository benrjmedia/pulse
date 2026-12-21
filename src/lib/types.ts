import type { Plan } from "./plans-shared";
export type Platform = "meta" | "google";
export type Channel = Platform | "other";

export type RangeKey = "7d" | "14d" | "30d" | "mtd" | "last_month";

export interface DateRange {
  key: RangeKey;
  label: string;
  since: string; // YYYY-MM-DD, inclusive, in APP_TIMEZONE
  until: string; // YYYY-MM-DD, inclusive
  days: number;
}

export interface ClientTargets {
  /** Target cost per real (GHL) lead. Drives most of the directions. */
  cpl: number;
  /** Monthly ad budget across Meta + Google, for pacing. */
  monthlyBudget?: number;
  /** Share of leads that should book an appointment (0-1). Default 0.4. */
  bookingRate?: number;
  /** Share of appointments that should show (0-1). Default 0.65. */
  showRate?: number;
  /** Minimum acceptable return on ad spend (revenue / spend). */
  minRoas?: number;
}

export interface ClientConfig {
  slug: string;
  name: string;
  /** Generate realistic sample data instead of calling the APIs. */
  demo?: boolean;
  currency?: string; // ISO code, default GBP
  metaAdAccountId?: string; // "act_123..." or "123..."
  googleAdsCustomerId?: string; // "123-456-7890"
  ghlLocationId?: string; // GHL sub-account (location) id
  targets: ClientTargets;
  /** Meta action types that count as a lead. Default: "lead" (all lead types). */
  metaLeadActionTypes?: string[];
  /**
   * When a lead counts as booked: once one of its deals in this pipeline reaches this
   * stage (or a later one) or is won. Not set: a GHL calendar appointment counts.
   */
  bookedStage?: BookedStage;
  /**
   * GHL pipelines Pulse leaves out (e.g. an imported archive). Not set: pipelines whose name looks
   * like an archive are left out. Empty: none are.
   */
  ignoredPipelines?: string[];
  /** Who at the client works the leads: used for the "bump" message. */
  contactName?: string;
  /** Their WhatsApp number, with country code, to open the bump message straight in WhatsApp. */
  contactPhone?: string;
  /** How often they get a "we're on it" update, in days: 1 = daily, 2 = every other day, 0 = never. Default 2. */
  updateEvery?: 0 | 1 | 2;
  /** Bumped to replace the client's lead report link with a new one (the old one stops working). */
  shareVersion?: number;
}

export interface BookedStage {
  pipeline: string;
  stage: string;
}

export interface PipelineInfo {
  name: string;
  /** Stage names in pipeline order. */
  stages: string[];
}

export type SourceState = "live" | "demo" | "off" | "error";
export interface SourceStatus {
  state: SourceState;
  message?: string;
  /** When this data was fetched from the API (ms since epoch); cached data can be a little old. */
  fetchedAt?: number;
  /** The last refresh failed with this message, so this is older data (from fetchedAt). */
  refreshFailed?: string;
}

export interface AdCampaign {
  platform: Platform;
  id: string;
  name: string;
  status: string;
  dailyBudget?: number;
  spend: number;
  impressions: number;
  clicks: number;
  /** Leads / conversions the ad platform claims. */
  platformLeads: number;
  frequency?: number; // Meta
  searchImpressionShare?: number; // Google, 0-1
  budgetLostIS?: number; // Google, 0-1
  rankLostIS?: number; // Google, 0-1
}

export interface DailyAdPoint {
  date: string;
  platform: Platform;
  spend: number;
  platformLeads: number;
}

export interface Lead {
  id: string; // GHL contact id
  name: string;
  phone?: string;
  email?: string;
  createdAt: string; // ISO
  channel: Channel;
  sourceLabel: string;
  /** utm_campaign / campaign id captured by GHL, used to match ad campaigns. */
  campaignRef?: string;
}

export type OppStatus = "open" | "won" | "lost" | "abandoned";
export interface Opportunity {
  id: string;
  contactId?: string;
  name: string;
  status: OppStatus;
  value: number;
  pipeline: string;
  stage: string;
  stageIndex: number; // position of the stage in its pipeline, 0 = first
  createdAt: string;
  lastStageChangeAt?: string;
  lastStatusChangeAt?: string;
}

export interface Appointment {
  id: string;
  contactId?: string;
  startTime: string; // ISO
  status: string; // new | confirmed | cancelled | showed | noshow | invalid
}

export interface AdSourceData {
  campaigns: AdCampaign[];
  daily: DailyAdPoint[];
  status: SourceStatus;
}

export interface GhlData {
  leads: Lead[];
  opportunities: Opportunity[];
  pipelines: PipelineInfo[];
  appointments: Appointment[];
  status: SourceStatus;
}

export interface Snapshot {
  meta: AdSourceData;
  google: AdSourceData;
  ghl: GhlData;
  /** First replies to recent leads, from GHL conversations (current period only). */
  replies?: RepliesData;
  /** What's spending right now (current period only). */
  recent?: RecentDelivery;
}

/** ISO times of the first outbound reply, and of the first call or message from a team member. */
export interface FirstReply {
  first?: string;
  team?: string;
}

export interface RepliesData {
  /** Messages are read from this time on; leads created before it aren't judged. */
  since: string;
  byContact: Record<string, FirstReply>;
  status: SourceStatus;
  /** Outbound messages seen since `since`, by GHL message type, and whether that type counts as a reply. */
  outbound?: { type: string; count: number; counted: boolean }[];
}

/**
 * Spend per campaign ID over the last few days, to tell campaigns that are running now from
 * ones that are paused or stopped. null when the platform isn't connected or the call failed.
 */
export interface RecentDelivery {
  days: number;
  meta: Record<string, number> | null;
  google: Record<string, number> | null;
}

export interface SpeedToLead {
  since: string;
  /** Leads judged: created since `since` and at least 15 minutes old. */
  leads: number;
  replied: number;
  noReply: number;
  medianMins: number | null;
  within5: number | null;
  /** Share of leads that got a call or a message from a team member. */
  teamTouched: number | null;
  /** Outbound messages in GHL over the same window, by type: shows what was and wasn't counted. */
  outbound: { type: string; count: number; counted: boolean }[];
  /** Leads by how long the first reply took, fastest first; "none" = no reply yet. */
  buckets: { key: ReplyBucket; label: string; count: number }[];
}

export type ReplyBucket = "5m" | "1h" | "24h" | "later" | "none";

export interface ChannelMetrics {
  channel: Channel;
  spend: number;
  impressions: number;
  clicks: number;
  platformLeads: number;
  ghlLeads: number;
  booked: number;
  showed: number;
  won: number;
  revenue: number;
  cpl: number | null;
  costPerBooking: number | null;
  roas: number | null;
  /** GHL leads ÷ platform-reported leads. */
  matchRate: number | null;
}

export interface CampaignRow extends AdCampaign {
  /** Switched on and spent in the last few days. Ad advice is only given for running campaigns. */
  running: boolean;
  ghlLeads: number;
  /** Cost per lead using GHL leads when campaign attribution is good enough, else platform leads. */
  cpl: number | null;
  cplBasis: "ghl" | "platform";
  ctr: number | null;
}

export interface Totals {
  spend: number;
  platformLeads: number;
  ghlLeads: number;
  /** GHL leads from paid channels whose spend we have (a failing source's leads are left out). */
  paidLeads: number;
  booked: number;
  bookingRate: number | null;
  showRate: number | null;
  won: number;
  /** Won revenue from every lead, organic included. */
  revenue: number;
  /** Won revenue from paid-channel leads only: what ROAS uses. */
  paidRevenue: number;
  cpl: number | null;
  costPerBooking: number | null;
  /** Paid revenue ÷ spend. Null until a paid lead's won deal has a value (no spend, or nothing to measure yet). */
  roas: number | null;
}

export interface DailyRow {
  date: string;
  metaSpend: number;
  googleSpend: number;
  metaLeads: number;
  googleLeads: number;
  otherLeads: number;
}

export interface LeadToAction extends Lead {
  ageHours: number;
  stage?: string;
  /** Minutes to the first reply; null = no reply yet; undefined = not known. */
  firstReplyMins?: number | null;
}

export interface StaleDeal extends Opportunity {
  daysInStage: number;
}

export type Severity = "critical" | "warning" | "opportunity" | "info";
export type Area = "Ads" | "Sales" | "Tracking" | "Ops";

export interface Direction {
  id: string;
  severity: Severity;
  area: Area;
  title: string;
  why: string;
  action: string;
  /** Rough monthly £ impact, used for sorting when present. */
  impact?: number;
  clientSlug: string;
  clientName: string;
  /** Set when one direction covers several clients (e.g. the same token failing for all). */
  clients?: { slug: string; name: string }[];
}

export interface ClientReport {
  client: ClientConfig;
  range: DateRange;
  prevRange: DateRange;
  sources: { meta: SourceStatus; google: SourceStatus; ghl: SourceStatus };
  totals: Totals;
  prevTotals: Totals;
  channels: ChannelMetrics[];
  campaigns: CampaignRow[];
  daily: DailyRow[];
  leadsToAction: LeadToAction[];
  staleDeals: StaleDeal[];
  pastAppointments: { showed: number; noshow: number; unmarked: number };
  attributionCoverage: { meta: number | null; google: number | null };
  unattributedLeads: number;
  /**
   * Month spend so far plus the current daily rate for the days left. null when the period
   * doesn't reach this month (e.g. last month).
   */
  /**
   * `plannedBudget`: this month's budget after planned changes (ads off, budget at x%); the
   * projection assumes the plan is followed for the days left.
   */
  pacing: { avgDailySpend: number; projectedMonth: number; spentSoFar: number | null; monthlyBudget?: number; plannedBudget?: number } | null;
  /** The team's planned changes for this client (ads off, lower budget, notes), all of them. */
  plans: Plan[];
  /** Which platforms have a campaign running right now. */
  adsRunning: { meta: boolean; google: boolean };
  /** False when GHL has no calendar appointments at all, so booking numbers mean nothing. */
  bookingTracked: boolean;
  /** How "booked" is measured for this client. `problem` is set when the chosen stage can't be found. */
  booking: { mode: "calendar" | "stage"; stage?: string; problem?: string };
  /** Open deals created more than OLD_DEAL_DAYS ago: pipeline clutter, not live deals. */
  oldOpenDeals: { count: number; value: number };
  /** When the oldest of the live data on this report was fetched. */
  fetchedAt?: number;
  /** Speed to lead over the last 7 days; null when it can't be measured. */
  speed: SpeedToLead | null;
  speedStatus: SourceStatus;
  directions: Direction[];
  health: "on_track" | "attention" | "at_risk";
}

/** Claude's written read of one client's last 7 complete days. */
export interface WeeklySummary {
  headline: string;
  changes: string[];
  actions: string[];
  /** The 7 days it covers (YYYY-MM-DD). */
  since: string;
  until: string;
  writtenAt: number;
  model: string;
}
