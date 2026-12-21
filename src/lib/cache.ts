/**
 * Stale-while-revalidate cache for API data, shared across serverless instances.
 *
 * Each data source (Meta, Google, GHL leads, GHL pipeline) is cached on its own, so
 * one failing source doesn't force the others to be fetched again. Entries live in
 * memory and, when Upstash Redis is connected, in Redis too.
 *  - Younger than FRESH: served as is.
 *  - Older, but younger than MAX_STALE: served straight away, refreshed in the
 *    background after the page has been sent.
 *  - Older than that, or missing: fetched while the page waits.
 * Failed fetches are only remembered for a minute, and never replace good data in Redis.
 * When a fetch fails, the last good data (up to KEEP, a day) is served instead, with the failed
 * result alongside so the page can say the refresh didn't work.
 */
import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { hasRedis, redis } from "./store";

const FRESH_MS = Number(process.env.CACHE_MINUTES ?? 15) * 60_000;
const MAX_STALE_MS = Number(process.env.CACHE_STALE_HOURS ?? 3) * 3_600_000;
const ERROR_MS = 60_000;
/** How long the last good data is kept to fall back on when a refresh fails. */
const KEEP_MS = 24 * 3_600_000;
const MAX_REDIS_BYTES = 4_000_000;
const PREFIX = "pulse:cache:v1:";

type Entry<T> = { at: number; value: T };
/** `failed`: this refresh failed and `value` is the last good data, from `at`. */
export type Cached<T> = { value: T; at: number; failed?: T };

const mem = new Map<string, Entry<unknown>>();
const errors = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<Entry<unknown>>>();

export function cacheKey(...parts: unknown[]): string {
  return PREFIX + createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

async function readEntry<T>(key: string): Promise<Entry<T> | undefined> {
  const local = mem.get(key) as Entry<T> | undefined;
  // A fresh copy in this instance's memory is good enough. An older one may have been refreshed by
  // another instance since, so check Redis and keep whichever is newer: otherwise two pages (or two
  // visits) can show different "Updated" times for the same data.
  if (!hasRedis() || (local && Date.now() - local.at < FRESH_MS)) return local;
  try {
    const raw = await redis(["GET", key]);
    if (!raw) return local;
    const entry = JSON.parse(raw) as Entry<T>;
    if (local && local.at >= entry.at) return local;
    remember(key, entry);
    return entry;
  } catch {
    return local; // cache trouble must never break the page
  }
}

function remember(key: string, entry: Entry<unknown>) {
  mem.delete(key);
  mem.set(key, entry);
  if (mem.size > 300) mem.delete(mem.keys().next().value!);
}

function load<T>(key: string, fetcher: () => Promise<T>, ok: (v: T) => boolean): Promise<Entry<T>> {
  const running = inflight.get(key);
  if (running) return running as Promise<Entry<T>>;
  const p = (async () => {
    const value = await fetcher();
    const entry = { at: Date.now(), value };
    if (!ok(value)) {
      errors.set(key, entry);
      return entry;
    }
    errors.delete(key);
    remember(key, entry);
    if (hasRedis()) {
      const text = JSON.stringify(entry);
      if (text.length <= MAX_REDIS_BYTES) {
        await redis(["SET", key, text, "PX", KEEP_MS]).catch(() => undefined);
      }
    }
    return entry;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function inBackground(task: () => Promise<unknown>) {
  try {
    after(task); // runs once the page has been sent (Vercel keeps the function alive for it)
  } catch {
    void task().catch(() => undefined); // outside a request, e.g. scripts
  }
}

export async function swr<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts: { ok: (v: T) => boolean; force?: boolean },
): Promise<Cached<T>> {
  const entry = await readEntry<T>(key);
  const age = entry ? Date.now() - entry.at : Infinity;
  const fallback = (r: Entry<T>): Cached<T> => (!opts.ok(r.value) && entry && age < KEEP_MS ? { ...entry, failed: r.value } : r);
  if (!opts.force) {
    const err = errors.get(key) as Entry<T> | undefined;
    const recentError = err && Date.now() - err.at < ERROR_MS ? err : undefined;
    if (entry && age < FRESH_MS) return entry;
    if (entry && age < MAX_STALE_MS) {
      // Keep showing the last good data; try again in the background.
      if (!recentError) inBackground(() => load(key, fetcher, opts.ok).catch(() => undefined));
      return entry;
    }
    if (recentError) return fallback(recentError);
  }
  return fallback(await load(key, fetcher, opts.ok));
}
