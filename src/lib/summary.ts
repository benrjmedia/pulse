/**
 * AI weekly summary: Claude reads one client's last 7 complete days (the same numbers and
 * directions the dashboard shows) and writes a headline, what changed and what to do.
 * Written on demand from the client page, and for every client before Monday's digest.
 * Stored as a Redis hash (one field per client), or data/summaries.json without Redis.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaJSONSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { cache } from "react";
import { getAllReports, getClientReport } from "./data";
import { addDays, todayLocal } from "./dates";
import { errorText } from "./format";
import { loadSettings, type AiCreds } from "./settings";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";
import type { ClientReport, Totals, WeeklySummary } from "./types";

export const SUMMARY_MODEL = "claude-opus-5-5";
const HASH = "pulse:summaries";
const FILE = "summaries.json";

// ---------- storage ----------

/** Stored summaries by client slug (uncached: use after writing). */
export async function readSummaries(): Promise<Record<string, WeeklySummary>> {
  try {
    if (hasRedis()) {
      const flat: string[] = (await redis(["HGETALL", HASH])) ?? [];
      const out: Record<string, WeeklySummary> = {};
      for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
      return out;
    }
    return (await readJsonFile<Record<string, WeeklySummary>>(FILE)) ?? {};
  } catch {
    return {}; // a nice-to-have; never break the dashboard over it
  }
}

export const getSummaries = cache(readSummaries);

// File mode reads, changes and rewrites the whole file, so saves take turns.
let fileQueue: Promise<unknown> = Promise.resolve();

async function saveSummary(slug: string, s: WeeklySummary): Promise<void> {
  if (hasRedis()) {
    await redis(["HSET", HASH, slug, JSON.stringify(s)]); // one field per client: safe in parallel
    return;
  }
  const run = fileQueue.then(async () => {
    const all = (await readJsonFile<Record<string, WeeklySummary>>(FILE)) ?? {};
    all[slug] = s;
    await writeJsonFile(FILE, all);
  });
  fileQueue = run.catch(() => {});
  await run;
}

// ---------- what Claude sees ----------

const SYSTEM = `You write the weekly read for one client of RJ Media, a performance marketing agency that runs Meta and Google Ads for local service businesses and tracks every lead in GoHighLevel (GHL). The readers are the agency's account managers, who will act on it today.

You get the client's numbers for the last 7 complete days, the 7 days before for comparison, and the rule-based directions the dashboard has already raised. Write:
- headline: one sentence, the single most important thing about this client this week. Give the conclusion, not a list of numbers.
- changes: 2 to 4 bullets on what moved against the week before and the likely reason, with the numbers.
- actions: 2 or 3 bullets, the most valuable things to do this week, each a concrete step someone can start today. Fix the biggest money leak first.

Rules:
- Use only the numbers given. Don't invent figures, campaign names or causes the data doesn't show. If the reason for a change isn't visible, say so briefly.
- If a data source is failing or not connected, say what that means for the numbers instead of drawing conclusions from them.
- Small numbers swing a lot. Don't call a change of a few leads a trend.
- True CPL is ad spend divided by leads that actually reached GHL from paid channels. "leadsReportedByAds" is what Meta and Google claim, which is often higher.
- Revenue and won deals only count deals from leads created that week, so the latest week looks lower until those leads close. Don't read a drop in revenue as bad news on its own.
- Money in the client's currency, rounded to whole units. Percentages as whole numbers.
- Plain UK English. No jargon beyond CPL, ROAS and show rate. No hype, no emojis. Each bullet under 25 words.`;

const SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string", description: "One sentence: the most important thing this week." },
    changes: { type: "array", items: { type: "string" }, description: "2 to 4 bullets: what moved and why." },
    actions: { type: "array", items: { type: "string" }, description: "2 or 3 bullets: what to do this week." },
  },
  required: ["headline", "changes", "actions"],
  additionalProperties: false,
} as const;

const round = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d;

/** The numbers behind the summary, as compact JSON. Exported for tests. */
export function summaryFacts(r: ClientReport) {
  const live = (k: keyof ClientReport["sources"]) => r.sources[k].state === "live" || r.sources[k].state === "demo";
  const totals = (t: Totals) => ({
    adSpend: round(t.spend),
    leadsReportedByAds: t.platformLeads,
    leadsInGhl: t.ghlLeads,
    paidLeadsInGhl: t.paidLeads,
    trueCpl: round(t.cpl),
    booked: r.bookingTracked ? t.booked : null,
    bookingRate: r.bookingTracked ? round(t.bookingRate, 3) : null,
    showRate: round(t.showRate, 3),
    costPerBooking: r.bookingTracked ? round(t.costPerBooking) : null,
    wonDeals: t.won,
    revenue: round(t.revenue),
    roas: round(t.roas),
  });
  return {
    client: { name: r.client.name, currency: r.client.currency ?? "GBP", targets: r.client.targets },
    thisWeek: { from: r.range.since, to: r.range.until, ...totals(r.totals) },
    weekBefore: { from: r.prevRange.since, to: r.prevRange.until, ...totals(r.prevTotals) },
    bookedMeans: !r.bookingTracked
      ? "not tracked: no GHL calendar appointments and no booked stage set"
      : r.booking.mode === "stage" ? `the lead's deal reached the "${r.booking.stage}" stage or later` : "the lead has a GHL calendar appointment",
    dataSources: Object.fromEntries(
      (["meta", "google", "ghl"] as const).map((k) => [k, live(k) ? "ok" : `${r.sources[k].state}${r.sources[k].message ? `: ${r.sources[k].message}` : ""}`]),
    ),
    channels: r.channels.map((c) => ({
      channel: c.channel,
      adSpend: round(c.spend),
      leadsReportedByAds: c.platformLeads,
      leadsInGhl: c.ghlLeads,
      cpl: round(c.cpl),
      booked: r.bookingTracked ? c.booked : null,
      wonDeals: c.won,
      revenue: round(c.revenue),
    })),
    campaigns: [...r.campaigns]
      .filter((c) => c.spend > 0)
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 12)
      .map((c) => ({
        platform: c.platform,
        name: c.name,
        status: c.status,
        adSpend: round(c.spend),
        leadsReportedByAds: c.platformLeads,
        leadsInGhl: c.cplBasis === "ghl" ? c.ghlLeads : null,
        cpl: round(c.cpl),
        ctr: round(c.ctr, 4),
        frequency: round(c.frequency),
        searchLostToBudget: round(c.budgetLostIS, 2),
        searchLostToRank: round(c.rankLostIS, 2),
      })),
    budget: r.pacing && {
      avgDailySpend: round(r.pacing.avgDailySpend),
      projectedMonth: round(r.pacing.projectedMonth),
      monthlyBudget: r.pacing.monthlyBudget ?? null,
    },
    speedToLead: r.speed && {
      leadsMeasured: r.speed.leads,
      noReplyAtAll: r.speed.noReply,
      medianMinutesToFirstReply: round(r.speed.medianMins, 1),
      shareRepliedWithin5Min: round(r.speed.within5, 2),
      shareTouchedByTeam: round(r.speed.teamTouched, 2),
    },
    sales: {
      recentLeadsNotYetBooked: r.leadsToAction.length,
      appointmentsLastWeek: r.pastAppointments,
      stuckDeals: r.staleDeals.length,
      stuckDealsValue: round(r.staleDeals.reduce((s, d) => s + d.value, 0)),
    },
    directionsAlreadyRaised: r.directions.slice(0, 10).map((d) => ({ severity: d.severity, title: d.title, why: d.why })),
  };
}

// ---------- Claude ----------

function client(apiKey: string) {
  return new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
}

/** Turns an API error into something the team can act on. */
function friendly(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "The Claude API key was rejected. Check it in Settings › Weekly summary.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This Claude API key isn't allowed to use the model. Check the key's workspace in the Claude Console.";
  if (e instanceof Anthropic.RateLimitError) return "Claude is busy or the rate limit was hit. Try again in a minute.";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`.trim();
  return errorText(e);
}

export async function writeSummary(r: ClientReport, creds: AiCreds): Promise<WeeklySummary> {
  if (!creds.apiKey) throw new Error("Add a Claude API key in Settings › Weekly summary first.");
  let res;
  try {
    res = await client(creds.apiKey).beta.messages.parse({
      model: SUMMARY_MODEL,
      max_tokens: 16000,
      // If Claude declines for policy reasons, the API retries on its recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: betaJSONSchemaOutputFormat(SCHEMA) },
      messages: [{ role: "user", content: `Numbers for ${r.client.name}:\n\n${JSON.stringify(summaryFacts(r))}` }],
    });
  } catch (e) {
    throw new Error(friendly(e));
  }
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this summary. Try again, or check the client's data.");
  const out = res.parsed_output;
  if (!out || typeof out.headline !== "string" || !Array.isArray(out.changes) || !Array.isArray(out.actions)) {
    throw new Error(res.stop_reason === "max_tokens" ? "Claude's answer was cut off. Try again." : "Claude's answer wasn't in the expected shape. Try again.");
  }
  const clean = (xs: unknown[], max: number) => xs.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).slice(0, max);
  return {
    headline: out.headline.trim(),
    changes: clean(out.changes, 4),
    actions: clean(out.actions, 3),
    since: r.range.since,
    until: r.range.until,
    writtenAt: Date.now(),
    model: res.model,
  };
}

/** The last 7 complete days (to yesterday), so a Monday-morning summary isn't skewed by today. */
const lastCompleteDay = () => addDays(todayLocal(), -1);

export async function writeClientSummary(slug: string): Promise<WeeklySummary> {
  const s = await loadSettings();
  const r = await getClientReport(slug, "7d", false, lastCompleteDay());
  if (!r) throw new Error("Client not found.");
  const summary = await writeSummary(r, s.ai);
  await saveSummary(slug, summary);
  return summary;
}

/** Writes a fresh summary for every client, three at a time. Failures don't stop the rest. */
export async function writeAllSummaries(fresh = false): Promise<{ slug: string; name: string; ok: boolean; message?: string }[]> {
  const s = await loadSettings();
  if (!s.ai.apiKey) return [];
  const reports = await getAllReports("7d", fresh, lastCompleteDay());
  const results: { slug: string; name: string; ok: boolean; message?: string }[] = [];
  const queue = [...reports];
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        try {
          await saveSummary(r.client.slug, await writeSummary(r, s.ai));
          results.push({ slug: r.client.slug, name: r.client.name, ok: true });
        } catch (e) {
          results.push({ slug: r.client.slug, name: r.client.name, ok: false, message: errorText(e) });
        }
      }
    }),
  );
  return results;
}

/** Settings › Test: checks the key can see the model, without spending tokens. */
export async function testClaude(creds: AiCreds): Promise<{ ok: boolean; message: string }> {
  if (!creds.apiKey) return { ok: false, message: "Paste a Claude API key first." };
  try {
    const m = await client(creds.apiKey).models.retrieve(SUMMARY_MODEL);
    return { ok: true, message: `Connected. ${m.display_name} will write the summaries.` };
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) return { ok: false, message: `The key works, but ${SUMMARY_MODEL} isn't available to it.` };
    return { ok: false, message: friendly(e) };
  }
}
