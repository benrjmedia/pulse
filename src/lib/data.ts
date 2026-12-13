import { clients, getClient } from "@/config/clients";
import { previousRange, resolveRange } from "./dates";
import { demoSnapshot } from "./demo";
import { buildReport } from "./metrics";
import { fetchGhl } from "./sources/ghl";
import { fetchGoogle } from "./sources/google";
import { fetchMeta } from "./sources/meta";
import type { ClientConfig, ClientReport, DateRange, RangeKey, Snapshot } from "./types";

const TTL_MS = Number(process.env.CACHE_MINUTES ?? 10) * 60_000;
const cache = new Map<string, { at: number; value: Promise<Snapshot> }>();

async function loadSnapshot(client: ClientConfig, range: DateRange): Promise<Snapshot> {
  if (client.demo) return demoSnapshot(client, range);
  const [meta, google, ghl] = await Promise.all([
    fetchMeta(client, range),
    fetchGoogle(client, range),
    fetchGhl(client, range),
  ]);
  return { meta, google, ghl };
}

/** Snapshots are cached in memory for CACHE_MINUTES; failed sources are not cached. */
async function getSnapshot(client: ClientConfig, range: DateRange, fresh = false): Promise<Snapshot> {
  const key = `${client.slug}|${range.since}|${range.until}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = loadSnapshot(client, range);
  cache.set(key, { at: Date.now(), value });
  const snap = await value;
  if ([snap.meta, snap.google, snap.ghl].some((s) => s.status.state === "error")) cache.delete(key);
  return snap;
}

export async function getClientReport(slug: string, key: RangeKey, fresh = false): Promise<ClientReport | null> {
  const client = getClient(slug);
  if (!client) return null;
  const range = resolveRange(key);
  const prev = previousRange(range);
  const [cur, before] = await Promise.all([getSnapshot(client, range, fresh), getSnapshot(client, prev, fresh)]);
  return buildReport(client, range, prev, cur, before);
}

export async function getAllReports(key: RangeKey, fresh = false): Promise<ClientReport[]> {
  const reports = await Promise.all(clients.map((c) => getClientReport(c.slug, key, fresh)));
  return reports.filter((r): r is ClientReport => r !== null);
}
