/**
 * The team's activity per client: directions marked done, new ads launched, client updates sent.
 * Feeds the Today page (Friday launches, updates due) and the "what we've done" part of client
 * updates. Stored as a Redis hash (one field per client), or data/activity.json without Redis.
 */
import "server-only";
import { cache } from "react";
import type { Activity, ActivityLog } from "./activity-shared";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";

export type { Activity, ActivityLog } from "./activity-shared";

const HASH = "pulse:activity";
const FILE = "activity.json";
const KEEP = 80;
const KEEP_DAYS = 90;
const DAY = 86_400_000;

async function readAll(): Promise<ActivityLog> {
  try {
    if (hasRedis()) {
      const flat: string[] = (await redis(["HGETALL", HASH])) ?? [];
      const out: ActivityLog = {};
      for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
      return out;
    }
    return (await readJsonFile<ActivityLog>(FILE)) ?? {};
  } catch {
    return {}; // a nice-to-have; never break a page over it
  }
}

export const getActivity = cache(readAll);

// File mode reads, changes and rewrites the whole file, so changes take turns.
let queue: Promise<unknown> = Promise.resolve();

/** Changes one client's log. Newest first, capped, old entries dropped. */
export async function changeActivity(slug: string, f: (log: Activity[]) => Activity[]): Promise<void> {
  const run = queue.then(async () => {
    const now = Date.now();
    const tidy = (log: Activity[]) => f(log).filter((a) => now - a.at < KEEP_DAYS * DAY).sort((a, b) => b.at - a.at).slice(0, KEEP);
    if (hasRedis()) {
      const raw: string | null = await redis(["HGET", HASH, slug]);
      await redis(["HSET", HASH, slug, JSON.stringify(tidy(raw ? JSON.parse(raw) : []))]);
      return;
    }
    const all = (await readJsonFile<ActivityLog>(FILE)) ?? {};
    all[slug] = tidy(all[slug] ?? []);
    await writeJsonFile(FILE, all);
  });
  queue = run.catch(() => {});
  await run;
}

export const logActivity = (slug: string, a: Omit<Activity, "at">) => changeActivity(slug, (log) => [{ ...a, at: Date.now() }, ...log]);

export { isThisWeek, launchDay, weekStartDate } from "./activity-shared";
