import "server-only";
import { previousRange, resolveRange } from "./dates";
import { demoSnapshot } from "./demo";
import { buildReport } from "./metrics";
import { loadSettings, type Settings } from "./settings";
import { fetchGhl } from "./sources/ghl";
import { fetchGoogle } from "./sources/google";
import { fetchMeta } from "./sources/meta";
import type { ClientConfig, ClientReport, DateRange, RangeKey, Snapshot } from "./types";

const TTL_MS = Number(process.env.CACHE_MINUTES ?? 10) * 60_000;
const cache = new Map<string, { at: number; value: Promise<Snapshot> }>();

async function loadSnapshot(client: ClientConfig, range: DateRange, s: Settings): Promise<Snapshot> {
  if (client.demo) return demoSnapshot(client, range);
  const [meta, google, ghl] = await Promise.all([
    fetchMeta(client, range, s.meta),
    fetchGoogle(client, range, s.google),
    fetchGhl(client, range, s.ghlTokens[client.slug]),
  ]);
  return { meta, google, ghl };
}

/**
 * Snapshots are cached in memory for CACHE_MINUTES. The key includes the settings
 * timestamp, so saving anything in Settings shows fresh data straight away.
 * Snapshots with a failed source are not cached.
 */
async function getSnapshot(client: ClientConfig, range: DateRange, s: Settings, fresh = false): Promise<Snapshot> {
  const key = `${s.updatedAt}|${JSON.stringify(client)}|${range.since}|${range.until}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = loadSnapshot(client, range, s);
  cache.set(key, { at: Date.now(), value });
  const snap = await value;
  if ([snap.meta, snap.google, snap.ghl].some((x) => x.status.state === "error")) cache.delete(key);
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return snap;
}

export async function getClientReport(slug: string, key: RangeKey, fresh = false): Promise<ClientReport | null> {
  const s = await loadSettings();
  const client = s.clients.find((c) => c.slug === slug);
  if (!client) return null;
  const range = resolveRange(key);
  const prev = previousRange(range);
  const [cur, before] = await Promise.all([getSnapshot(client, range, s, fresh), getSnapshot(client, prev, s, fresh)]);
  return buildReport(client, range, prev, cur, before);
}

export async function getAllReports(key: RangeKey, fresh = false): Promise<ClientReport[]> {
  const s = await loadSettings();
  const reports = await Promise.all(s.clients.map((c) => getClientReport(c.slug, key, fresh)));
  return reports.filter((r): r is ClientReport => r !== null);
}
