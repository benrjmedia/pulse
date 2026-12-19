import "server-only";
import { cacheKey, swr, type Cached } from "./cache";
import { previousRange, resolveRange } from "./dates";
import { demoSnapshot } from "./demo";
import { buildReport } from "./metrics";
import { loadSettings, type Settings } from "./settings";
import { fetchGhlActivity, fetchGhlPipeline, fetchGhlReplies } from "./sources/ghl";
import { fetchGoogle } from "./sources/google";
import { fetchMeta } from "./sources/meta";
import type { ClientConfig, ClientReport, DateRange, PipelineInfo, RangeKey, Snapshot, SourceStatus } from "./types";

const ok = (v: { status: SourceStatus }) => v.status.state !== "error";
const stamp = <T extends { status: SourceStatus }>(c: Cached<T>): T => ({
  ...c.value,
  status: { ...c.value.status, fetchedAt: c.value.status.state === "live" ? c.at : undefined },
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

async function getSnapshot(client: ClientConfig, range: DateRange, s: Settings, force: boolean): Promise<Snapshot> {
  if (client.demo) return demoSnapshot(client, range);
  const v = s.updatedAt;
  const token = s.ghlTokens[client.slug];
  const [meta, google, activity, pipeline] = await Promise.all([
    swr(cacheKey("meta", v, client.metaAdAccountId, client.metaLeadActionTypes, range.since, range.until),
      () => fetchMeta(client, range, s.meta), { ok, force }),
    swr(cacheKey("google", v, client.googleAdsCustomerId, range.since, range.until),
      () => fetchGoogle(client, range, s.google), { ok, force }),
    swr(cacheKey("ghl-activity", v, client.slug, client.ghlLocationId, range.since, range.until),
      () => fetchGhlActivity(client, range, token), { ok, force }),
    swr(pipelineKey(s, client), () => fetchGhlPipeline(client, token), { ok, force }),
  ]);
  const a = stamp(activity);
  const p = stamp(pipeline);
  const times = [a.status.fetchedAt, p.status.fetchedAt].filter((t): t is number => t != null);
  const ghlStatus: SourceStatus =
    a.status.state === "error" ? a.status
    : p.status.state === "error" ? p.status
    : { ...a.status, fetchedAt: times.length ? Math.min(...times) : undefined };
  return {
    meta: stamp(meta),
    google: stamp(google),
    ghl: { leads: a.leads, appointments: a.appointments, opportunities: p.opportunities, pipelines: p.pipelines, status: ghlStatus },
  };
}

/** `today` moves the range back, e.g. to yesterday for the last 7 complete days. */
export async function getClientReport(slug: string, key: RangeKey, fresh = false, today?: string): Promise<ClientReport | null> {
  const s = await loadSettings();
  const client = s.clients.find((c) => c.slug === slug);
  if (!client) return null;
  const range = resolveRange(key, today);
  const prev = previousRange(range);
  const [cur, before, replies] = await Promise.all([
    getSnapshot(client, range, s, fresh),
    getSnapshot(client, prev, s, fresh),
    // Speed to lead: a rolling 7-day window, the same for every date range.
    client.demo ? undefined : swr(cacheKey("ghl-replies", s.updatedAt, client.slug, client.ghlLocationId),
      () => fetchGhlReplies(client, s.ghlTokens[client.slug]), { ok: (v) => v.status.state !== "error", force: fresh }),
  ]);
  if (replies) cur.replies = stamp(replies);
  return buildReport(client, range, prev, cur, before);
}

export async function getAllReports(key: RangeKey, fresh = false, today?: string): Promise<ClientReport[]> {
  const s = await loadSettings();
  const reports = await Promise.all(s.clients.map((c) => getClientReport(c.slug, key, fresh, today)));
  return reports.filter((r): r is ClientReport => r !== null);
}
