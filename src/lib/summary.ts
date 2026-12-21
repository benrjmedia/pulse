/**
 * Weekly summary: one client's last 7 complete days (the same numbers and directions the
 * dashboard shows) as a headline, what changed and what to do.
 * Written by Grok (xAI key), Claude (Anthropic key), or with no key by Pulse itself from the
 * numbers. Written on demand from the client page, and for every client before Monday's digest.
 * Stored as a Redis hash (one field per client), or data/summaries.json without Redis.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaJSONSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { cache } from "react";
import { getAllReports, getClientReport } from "./data";
import { addDays, todayLocal } from "./dates";
import { errorText, money, num, pct } from "./format";
import { planLabel, planOn, planSentence, relevantPlans } from "./plans-shared";
import { byPriority, firstStep } from "./priorities";
import { loadSettings, type AiCreds } from "./settings";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";
import type { ClientReport, Totals, WeeklySummary } from "./types";

export const SUMMARY_MODEL = "claude-opus-5-5";
/** Stored as the summary's model when Pulse wrote it without an AI. */
export const BUILTIN_MODEL = "pulse-built-in";
const XAI_URL = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(/\/$/, "");
/** Used only when the key can't list models. */
const GROK_FALLBACK_MODEL = "grok-4";

export type AiProvider = "grok" | "claude" | "builtin";
/** Grok if its key is set, else Claude, else Pulse writes it itself. */
export function aiProvider(creds: AiCreds): AiProvider {
  return creds.grokKey ? "grok" : creds.apiKey ? "claude" : "builtin";
}
/** "Grok", "Claude" or "Pulse", for "Written by …". */
export function writerName(model: string): string {
  return /^grok/i.test(model) ? "Grok" : /^claude/i.test(model) ? "Claude" : "Pulse";
}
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
- "plannedChanges" are decisions the agency and client made on purpose (ads off for a holiday, a lower budget). Never tell them to undo one, turn ads back on or raise budgets while it runs, and read drops in spend and leads in its light. Still flag leads that need a reply.
- If no ads are running and there's no planned change, the pause may still be on purpose (a holiday, the client asked). Don't tell them to turn ads back on; say they're off and to confirm it's intended.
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

/** Plans running now, starting in the next 2 weeks, or that ended in the last week. */
function relevantPlansFor(r: ClientReport) {
  const today = todayLocal();
  const { now, next, past } = relevantPlans(r.plans, today, 7);
  return [...now, ...next.filter((p) => p.from <= addDays(today, 14)), ...past];
}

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
      ...(r.pacing.plannedBudget != null ? { plannedBudgetThisMonth: round(r.pacing.plannedBudget) } : {}),
    },
    plannedChanges: relevantPlansFor(r).map(planSentence),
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
  const provider = aiProvider(creds);
  if (provider === "grok") return writeWithGrok(r, creds);
  if (provider === "builtin") return builtinSummary(r);
  return writeWithClaude(r, creds.apiKey!);
}

async function writeWithClaude(r: ClientReport, apiKey: string): Promise<WeeklySummary> {
  let res;
  try {
    res = await client(apiKey).beta.messages.parse({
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
  return shaped(r, out, res.model);
}

const clean = (xs: unknown[], max: number) => xs.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).slice(0, max);

function shaped(r: ClientReport, out: { headline: string; changes: unknown[]; actions: unknown[] }, model: string): WeeklySummary {
  return {
    headline: out.headline.trim(),
    changes: clean(out.changes, 4),
    actions: clean(out.actions, 3),
    since: r.range.since,
    until: r.range.until,
    writtenAt: Date.now(),
    model,
  };
}

// ---------- Grok (xAI): OpenAI-style chat completions ----------

async function xai<T>(path: string, key: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${XAI_URL}${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
      cache: "no-store",
    });
  } catch (e) {
    throw new Error((e as Error).name === "TimeoutError" ? "Grok took too long to answer. Try again." : `Couldn't reach Grok: ${errorText(e)}`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON: keep the text for the error
  }
  if (!res.ok) throw new GrokError(res.status, json, text);
  return json as T;
}

class GrokError extends Error {
  constructor(
    readonly status: number,
    json: unknown,
    text: string,
  ) {
    const j = json as { error?: string | { message?: string }; message?: string; code?: string } | null;
    const raw = (typeof j?.error === "string" ? j.error : j?.error?.message) ?? j?.message ?? text.slice(0, 200);
    let msg: string;
    if (status === 401 || (status === 400 && /api key|apikey|incorrect key/i.test(raw))) msg = "The Grok API key was rejected. Check it in Settings › Weekly summary.";
    else if (/credit|licen[cs]e|billing|spending limit/i.test(raw)) msg = "The Grok account has no credit left. Add some at console.x.ai › Billing, then try again.";
    else if (status === 403) msg = `Grok refused: ${raw}. Check the key's permissions at console.x.ai.`;
    else if (status === 404) msg = `Grok doesn't know that model. Clear "Grok model" in Settings to use the newest one. (${raw})`;
    else if (status === 429) msg = "Grok is busy or the rate limit was hit. Try again in a minute.";
    else msg = `Grok API error ${status}: ${raw}`;
    super(msg);
  }
}

/**
 * The newest Grok text model in a list of model ids: highest version, skipping image, video,
 * voice and coding models and "mini" ones, preferring the quicker "fast" variants. Exported for tests.
 */
export function pickGrokModel(ids: string[]): string | null {
  const version = (id: string) => {
    // grok-4.6 / grok-4-1-fast → 4.06 / 4.01; a date suffix (grok-4-0709) isn't a version.
    const m = id.match(/^grok-(\d+)(?:[.-](\d{1,2})(?![\d]))?/i);
    return m ? Number(m[1]) + Number(m[2] ?? 0) / 100 : -1;
  };
  const text = ids.filter((id) => /^grok-\d/i.test(id) && !/image|imagine|vision|video|voice|audio|tts|speech|embed|code|build/i.test(id));
  const score = (id: string) => [version(id), /mini/i.test(id) ? 0 : 1, /fast/i.test(id) ? 1 : 0, /non-reasoning/i.test(id) ? 1 : 0, -id.length];
  text.sort((a, b) => {
    const x = score(a), y = score(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return a.localeCompare(b);
  });
  return text[0] ?? null;
}

const pickedModel = new Map<string, Promise<string>>();

/** The model to use: the one set in Settings, else the newest the key can list (looked up once per key). */
async function grokModel(creds: AiCreds): Promise<string> {
  if (creds.grokModel?.trim()) return creds.grokModel.trim();
  const key = creds.grokKey!;
  let p = pickedModel.get(key);
  if (!p) {
    p = xai<{ data?: { id: string }[] }>("/models", key)
      .then((r) => pickGrokModel((r.data ?? []).map((m) => m.id)) ?? GROK_FALLBACK_MODEL)
      .catch((e) => {
        if (e instanceof GrokError && (e.status === 401 || e.status === 400)) throw e; // a bad key: say so
        return GROK_FALLBACK_MODEL; // the key may not be allowed to list models
      });
    pickedModel.set(key, p);
    p.catch(() => pickedModel.delete(key));
  }
  return p;
}

interface ChatCompletion {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
}

async function writeWithGrok(r: ClientReport, creds: AiCreds): Promise<WeeklySummary> {
  const model = await grokModel(creds);
  const res = await xai<ChatCompletion>("/chat/completions", creds.grokKey!, {
    model,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `Numbers for ${r.client.name}:\n\n${JSON.stringify(summaryFacts(r))}` },
    ],
    response_format: { type: "json_schema", json_schema: { name: "weekly_summary", schema: SCHEMA, strict: true } },
  });
  const choice = res.choices?.[0];
  if (choice?.message?.refusal) throw new Error("Grok declined to write this summary. Try again, or check the client's data.");
  let out: { headline?: unknown; changes?: unknown; actions?: unknown } | null = null;
  try {
    out = JSON.parse(choice?.message?.content ?? "");
  } catch {
    out = null;
  }
  if (!out || typeof out.headline !== "string" || !Array.isArray(out.changes) || !Array.isArray(out.actions)) {
    throw new Error(choice?.finish_reason === "length" ? "Grok's answer was cut off. Try again." : "Grok's answer wasn't in the expected shape. Try again.");
  }
  return shaped(r, { headline: out.headline, changes: out.changes, actions: out.actions }, res.model ?? model);
}

// ---------- built in: no AI, written from the numbers and directions ----------

const SOURCE_NAME = { meta: "Meta", google: "Google Ads", ghl: "GHL" } as const;

/**
 * The same three parts, without an AI: the biggest problem (or how CPL stands against target),
 * what moved against the week before, and the first step of the top directions. Exported for tests.
 */
export function builtinSummary(r: ClientReport): WeeklySummary {
  const c = r.client.currency;
  const t = r.totals;
  const p = r.prevTotals;
  const target = r.client.targets.cpl;
  const down = (["meta", "google", "ghl"] as const).filter((k) => r.sources[k].state === "error");
  const todo = [...r.directions].filter((d) => d.severity !== "info").sort(byPriority);
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

  // ---- headline: what matters most
  let headline: string;
  const { off, budget: lowered } = planOn(r.plans, todayLocal());
  if (off && !down.length && todo[0]?.severity !== "critical") headline = sentence(`${planLabel(off, todayLocal())}, as planned`);
  else if (down.length) headline = `${down.map((k) => SOURCE_NAME[k]).join(" and ")} data is missing this week, so the numbers are incomplete.`;
  else if (todo[0]?.severity === "critical") headline = sentence(`Fix first: ${lower(todo[0].title)}`);
  else if (t.cpl != null && target) {
    headline =
      t.cpl <= target
        ? `On target: ${num(t.paidLeads)} paid leads at ${money(t.cpl, c)} each, against a ${money(target, c)} target.`
        : `Leads cost ${money(t.cpl, c)}, ${pct(t.cpl / target - 1)} over the ${money(target, c)} target.`;
  } else if (t.ghlLeads) headline = `${num(t.ghlLeads)} leads this week from ${money(t.spend, c)} of ad spend.`;
  else headline = "No leads reached GHL this week.";

  // ---- what changed: the biggest moves against the week before
  type Move = { size: number; text: string };
  const moves: Move[] = [];
  const count = (label: string, now: number, before: number) => {
    const d = now - before;
    if (Math.abs(d) < 3 || !before || Math.abs(d / before) < 0.15) return;
    moves.push({ size: Math.abs(d / before), text: `${label} ${d > 0 ? "rose" : "fell"} to ${num(now)} from ${num(before)} (${d > 0 ? "+" : ""}${pct(d / before)}).` });
  };
  const cash = (label: string, now: number | null, before: number | null, note?: (up: boolean) => string) => {
    if (now == null || before == null || !before) return;
    const d = (now - before) / before;
    if (Math.abs(d) < 0.15 || Math.abs(now - before) < 1) return;
    moves.push({ size: Math.abs(d), text: `${label} ${d > 0 ? "rose" : "fell"} to ${money(now, c)} from ${money(before, c)}${note ? note(d > 0) : ""}.` });
  };
  const rate = (label: string, now: number | null, before: number | null) => {
    if (now == null || before == null) return;
    const d = now - before;
    if (Math.abs(d) < 0.05) return;
    moves.push({ size: Math.abs(d) * 2, text: `${label} ${d > 0 ? "rose" : "fell"} to ${pct(now)} from ${pct(before)}.` });
  };
  count("Leads in GHL", t.ghlLeads, p.ghlLeads);
  cash("Ad spend", t.spend, p.spend);
  cash("True CPL", t.cpl, p.cpl, (up) => (target ? (up ? `, against a ${money(target, c)} target` : `: cheaper leads`) : ""));
  if (r.bookingTracked) count("Bookings", t.booked, p.booked);
  rate("Show rate", t.showRate, p.showRate);
  moves.sort((a, b) => b.size - a.size);
  const changes = moves.slice(0, 4).map((m) => m.text);
  // A planned budget cut explains lower spend and fewer leads: say so first.
  if (lowered && !off) changes.unshift(sentence(`${planLabel(lowered, todayLocal())}, as planned, so expect less spend and fewer leads`));
  if (!p.ghlLeads && !p.spend) changes.push("No numbers for the week before to compare with.");
  else if (!changes.length) changes.push(`Steady against the week before: ${num(t.ghlLeads)} leads, ${money(t.spend, c)} spent.`);
  for (const k of down) changes.push(`${SOURCE_NAME[k]} isn't connected, so its numbers are left out. Fix it in Settings.`);

  // ---- do this week: the first step of the top directions
  const actions = todo.slice(0, 3).map((d) => `${sentence(d.title)} ${firstStep(d)}`);
  if (!actions.length) actions.push("Nothing urgent: keep budgets as they are and check again next week.");

  return { headline, changes, actions, since: r.range.since, until: r.range.until, writtenAt: Date.now(), model: BUILTIN_MODEL };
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

/** Settings › Test: checks whichever writer is set up, without spending tokens. */
export async function testAi(creds: AiCreds): Promise<{ ok: boolean; message: string }> {
  const provider = aiProvider(creds);
  if (provider === "builtin") return { ok: true, message: "No key set: Pulse writes the summaries itself from the numbers. Add a Grok or Claude key for an AI-written one." };
  if (provider === "claude") return testClaude(creds);
  try {
    const list = await xai<{ data?: { id: string }[] }>("/models", creds.grokKey!).catch((e) => {
      if (e instanceof GrokError && (e.status === 403 || e.status === 404)) return null; // the key may not be allowed to list models
      throw e;
    });
    const ids = (list?.data ?? []).map((m) => m.id);
    const model = creds.grokModel?.trim() || pickGrokModel(ids) || GROK_FALLBACK_MODEL;
    if (creds.grokModel?.trim() && ids.length && !ids.includes(model)) {
      return { ok: false, message: `The key works, but "${model}" isn't one of its models. Clear "Grok model" to use the newest.` };
    }
    return { ok: true, message: `Connected. ${model} will write the summaries.` };
  } catch (e) {
    return { ok: false, message: errorText(e) };
  }
}

async function testClaude(creds: AiCreds): Promise<{ ok: boolean; message: string }> {
  if (!creds.apiKey) return { ok: false, message: "Paste a Claude API key first." };
  try {
    const m = await client(creds.apiKey).models.retrieve(SUMMARY_MODEL);
    return { ok: true, message: `Connected. ${m.display_name} will write the summaries.` };
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) return { ok: false, message: `The key works, but ${SUMMARY_MODEL} isn't available to it.` };
    return { ok: false, message: friendly(e) };
  }
}
