/**
 * The Today page's ad decisions: one call per running campaign (pause, cut back, new ads, scale,
 * keep…). Calls come from the same directions the rest of Pulse shows, so they never disagree;
 * campaigns without a direction get keep / watch / too early from CPL against target.
 */
import type { CampaignRow, ClientReport, Direction } from "./types";

export type Call = "pause" | "cut" | "refresh" | "rank" | "scale" | "watch" | "keep" | "early";
export type CallTone = "critical" | "warning" | "opportunity" | "good" | "neutral";

export const CALLS: Record<Call, { label: string; tone: CallTone; order: number }> = {
  pause: { label: "Pause", tone: "critical", order: 0 },
  cut: { label: "Cut back", tone: "warning", order: 1 },
  refresh: { label: "New ads", tone: "warning", order: 2 },
  rank: { label: "Fix ad rank", tone: "warning", order: 3 },
  scale: { label: "Scale", tone: "opportunity", order: 4 },
  watch: { label: "Watch", tone: "neutral", order: 5 },
  early: { label: "Too early", tone: "neutral", order: 6 },
  keep: { label: "Keep", tone: "good", order: 7 },
};

const BY_PREFIX: [string, Call][] = [
  ["zero-", "pause"],
  ["highcpl-", "cut"],
  ["fatigue-", "refresh"],
  ["ctr-", "refresh"],
  ["rank-", "rank"],
  ["scale-", "scale"],
];

export interface AdCall {
  r: ClientReport;
  c: CampaignRow;
  call: Call;
  /** The direction behind the call, when there is one (for Done / Snooze and the first step). */
  d?: Direction;
}

export function callFor(r: ClientReport, c: CampaignRow): { call: Call; d?: Direction } {
  for (const [prefix, call] of BY_PREFIX) {
    const d = r.directions.find((x) => x.id === `${prefix}${c.id}`);
    // Creative fatigue at "info" level is a heads-up, not a call to act on.
    if (d && !(call === "refresh" && d.severity === "info")) return { call, d };
  }
  const target = r.client.targets.cpl;
  const leads = c.cplBasis === "ghl" ? c.ghlLeads : c.platformLeads;
  if (!target || c.spend < 2 * target || leads < 3) return { call: "early" };
  if (c.cpl != null && c.cpl <= target) return { call: "keep" };
  return { call: "watch" };
}

/** Every running campaign across clients, the calls that need action first, then by spend. */
export function adCalls(reports: ClientReport[]): AdCall[] {
  const out: AdCall[] = [];
  for (const r of reports) for (const c of r.campaigns) if (c.running && c.spend > 0) out.push({ r, c, ...callFor(r, c) });
  return out.sort((a, b) => CALLS[a.call].order - CALLS[b.call].order || b.c.spend - a.c.spend);
}

/** Opens the campaign in Ads Manager. Google's account links need an internal id its API doesn't give, so that one opens Google Ads. */
export function campaignLink(r: ClientReport, c: CampaignRow): { href: string; label: string; note?: string } {
  if (c.platform === "meta") {
    const act = (r.client.metaAdAccountId ?? "").replace(/^act_/, "");
    const q = new URLSearchParams({ ...(act ? { act } : {}), selected_campaign_ids: c.id });
    return { href: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?${q}`, label: "Open in Ads Manager" };
  }
  return { href: "https://ads.google.com/aw/campaigns", label: "Open Google Ads", note: r.client.googleAdsCustomerId ? `account ${r.client.googleAdsCustomerId}` : undefined };
}

/** Meta campaigns showing tired creative: a fatigue or low-CTR direction, or frequency 2.5+. */
export function tiredCampaigns(r: ClientReport): string[] {
  return r.campaigns
    .filter((c) => c.running && (r.directions.some((d) => d.id === `fatigue-${c.id}` || d.id === `ctr-${c.id}`) || (c.platform === "meta" && (c.frequency ?? 0) >= 2.5)))
    .map((c) => c.name);
}
