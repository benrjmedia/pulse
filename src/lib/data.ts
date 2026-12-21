import { getPlans } from "./plans";
import "server-only";
import { after } from "next/server";
import { cacheKey, swr, type Cached } from "./cache";
import { daysBetween, previousRange, RANGE_OPTIONS, resolveRange, todayLocal } from "./dates";
import { demoSnapshot } from "./demo";
import { buildReport } from "./metrics";
import { loadSettings, type Settings } from "./settings";
import { fetchGhlActivity, fetchGhlPipeline, fetchGhlReplies, coversRange, sliceActivity, type GhlActivity } from "./sources/ghl";
import { fetchGoogle, fetchGoogleRecent } from "./sources/google";
import { fetchMeta, fetchMetaRecent } from "./sources/meta";
import type { ClientConfig, ClientReport, DateRange, PipelineInfo, RangeKey, RecentDelivery, Snapshot, SourceStatus } from "./types";

const ok = (v: { status: SourceStatus }) => v.status.state !== "error";
const stamp = <T extends { status: SourceStatus }>(c: Cached<T>): T => ({
  ...c.value,
  status: {
    ...c.value.status,
    fetchedAt: c.value.status.state === "live" ? c.at : undefined,
    ...(c.failed ? { refreshFailed: c.failed.status.message ?? "The refresh failed." } : {}),
  },
});

/**
 * Each source is cached on its own (see cache.ts). Keys include the settings timestamp,
 * so saving anything in Settings fetches fresh data. The GHL pipeline doesn't depend on
 * the date range, so the current and previous period share one fetch.
 */
const pipelineKey = (s: Settings, client: ClientConfig) => cacheKey("ghl-pipeline", s.updatedAt, client.slug, client.ghlLocationId);

/** The client's GHL pipelines and stages, for the "counts as booked" setting. */
export async function getPipelines(slug: string): Promise<{ pipelines: PipelineInfo[]; problem?: string }> {
  const s = await loadSettings();
  const client = s.clients.find((c) => c.slug === slug);
  if (!client) return { pipelines: [] };
  if (client.demo) return { pipelines: demoSnapshot(client, resolveRange("7d")).ghl.pipelines };
  const res = await swr(pipelineKey(s, client), () => fetchGhlPipeline(client, s.ghlTokens[client.slug]), { ok });
  const st = res.value.status;
  return { pipelines: res.value.pipelines, problem: st.state === "live" ? undefined : st.message };
}

/** The widest window any date range on the page (and its previous period) needs, ending today. */
function activityWindow(today = todayLocal()): DateRange {
  let since = today;
  for (const o of RANGE_OPTIONS) {
    const p = previousRange(resolveRange(o.key, today));
    if (p.since < since) since = p.since;
  }
  return { key: "30d", label: "All ranges", since, until: today, days: daysBetween(since, today) };
}

/**
 * GHL leads and appointments are read once for every date range (about 3 months) and cut down
 * per range, so switching ranges doesn't go back to GHL. Falls back to one range's own fetch.
 */
async function getActivity(client: ClientConfig, range: DateRange, s: Settings, force: boolean): Promise<Cached<GhlActivity>> {
  const token = s.ghlTokens[client.slug];
  const key = (r: DateRange) => cacheKey("ghl-activity", s.updatedAt, client.slug, client.ghlLocationId, r.since, r.until);
  const win = activityWindow();
  if (range.since >= win.since && range.until <= win.until) {
    const all = await swr(key(win), () => fetchGhlActivity(client, win, token), { ok, force });
    if (ok(all.value) && coversRange(all.value, range)) return { at: all.at, value: sliceActivity(all.value, range) };
  }
  return swr(key(range), () => fetchGhlActivity(client, range, token), { ok, force });
}

async function getSnapshot(client: ClientConfig, range: DateRange, s: Settings, force: boolean): Promise<Snapshot> {
  if (client.demo) return demoSnapshot(client, range);
  const v = s.updatedAt;
  const token = s.ghlTokens[client.slug];
  const [meta, google, activity, pipeline] = await Promise.all([
    swr(cacheKey("meta", v, client.metaAdAccountId, client.metaLeadActionTypes, range.since, range.until),
      () => fetchMeta(client, range, s.meta), { ok, force }),
    swr(cacheKey("google", v, client.googleAdsCustomerId, range.since, range.until),
      () => fetchGoogle(client, range, s.google), { ok, force }),
    getActivity(client, range, s, force),
    swr(pipelineKey(s, client), () => fetchGhlPipeline(client, token), { ok, force }),
  ]);
  const a = stamp(activity);
  const p = stamp(pipeline);
  const times = [a.status.fetchedAt, p.status.fetchedAt].filter((t): t is number => t != null);
  const ghlStatus: SourceStatus =
    a.status.state === "error" ? a.status
    : p.status.state === "error" ? p.status
    : {
        ...a.status,
        fetchedAt: times.length ? Math.min(...times) : undefined,
        ...(a.status.refreshFailed || p.status.refreshFailed ? { refreshFailed: a.status.refreshFailed ?? p.status.refreshFailed } : {}),
      };
  return {
    meta: stamp(meta),
    google: stamp(google),
    ghl: { leads: a.leads, appointments: a.appointments, opportunities: p.opportunities, pipelines: p.pipelines, status: ghlStatus },
  };
}

// ---------- warming: load the other date ranges in the background ----------

const WARM_EVERY_MS = 5 * 60_000;
const warmedAt = new Map<string, number>();

/**
 * Once a page has been sent, loads the client's other date ranges (and their previous periods)
 * into the cache, one range at a time, so clicking between ranges is instant. Anything already
 * cached is skipped by the cache itself; this instance re-checks at most every 5 minutes.
 */
function warmOtherRanges(client: ClientConfig, s: Settings, current: RangeKey) {
  if (client.demo) return;
  const id = `${s.updatedAt}|${client.slug}`;
  if (Date.now() - (warmedAt.get(id) ?? 0) < WARM_EVERY_MS) return;
  warmedAt.set(id, Date.now());
  const task = async () => {
    for (const o of RANGE_OPTIONS) {
      if (o.key === current) continue;
      const range = resolveRange(o.key);
      await Promise.all([getSnapshot(client, range, s, false), getSnapshot(client, previousRange(range), s, false)]).catch(() => undefined);
    }
  };
  try {
    after(task);
  } catch {
    void task(); // outside a request, e.g. scripts
  }
}

// ---------- what's spending right now ----------

const RECENT_DAYS = 3;

/** Spend per campaign over the last 3 days, from Meta and Google. A failed call just leaves that platform unknown. */
async function loadRecent(client: ClientConfig, s: Settings): Promise<RecentDelivery> {
  const today = todayLocal();
  const quiet = <T,>(p: Promise<T>) => p.catch(() => null);
  const [meta, google] = await Promise.all([
    quiet(fetchMetaRecent(client, s.meta, RECENT_DAYS, today)),
    quiet(fetchGoogleRecent(client, s.google, RECENT_DAYS, today)),
  ]);
  return { days: RECENT_DAYS, meta, google };
}

/** `today` moves the range back, e.g. to yesterday for the last 7 complete days. */
export async function getClientReport(slug: string, key: RangeKey, fresh = false, today?: string): Promise<ClientReport | null> {
  const s = await loadSettings();
  const client = s.clients.find((c) => c.slug === slug);
  if (!client) return null;
  const range = resolveRange(key, today);
  const prev = previousRange(range);
  const [cur, before, replies, recent] = await Promise.all([
    getSnapshot(client, range, s, fresh),
    getSnapshot(client, prev, s, fresh),
    // Speed to lead: a rolling 7-day window, the same for every date range.
    client.demo ? undefined : swr(cacheKey("ghl-replies", s.updatedAt, client.slug, client.ghlLocationId),
      () => fetchGhlReplies(client, s.ghlTokens[client.slug]), { ok: (v) => v.status.state !== "error", force: fresh }),
    client.demo ? undefined : swr(cacheKey("recent", s.updatedAt, client.slug, client.metaAdAccountId, client.googleAdsCustomerId, todayLocal()),
      () => loadRecent(client, s), { ok: () => true, force: fresh }),
  ]);
  if (replies) cur.replies = stamp(replies);
  if (recent) cur.recent = recent.value;
  if (!today) warmOtherRanges(client, s, key);
  const plans = (await getPlans())[client.slug] ?? [];
  return buildReport(client, range, prev, cur, before, plans);
}

export async function getAllReports(key: RangeKey, fresh = false, today?: string): Promise<ClientReport[]> {
  const s = await loadSettings();
  const reports = await Promise.all(s.clients.map((c) => getClientReport(c.slug, key, fresh, today)));
  return reports.filter((r): r is ClientReport => r !== null);
}
