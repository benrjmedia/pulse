/**
 * Stores the planned changes per client (see plans-shared.ts): a Redis hash (one field per
 * client), or data/plans.json without Redis.
 */
import "server-only";
import { cache } from "react";
import type { Plan, Plans } from "./plans-shared";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";

export type { Plan, Plans } from "./plans-shared";

const HASH = "pulse:plans";
const FILE = "plans.json";
const KEEP = 50;

async function readAll(): Promise<Plans> {
  try {
    if (hasRedis()) {
      const flat: string[] = (await redis(["HGETALL", HASH])) ?? [];
      const out: Plans = {};
      for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
      return out;
    }
    return (await readJsonFile<Plans>(FILE)) ?? {};
  } catch {
    return {}; // never break a page over it
  }
}

export const getPlans = cache(readAll);

let queue: Promise<unknown> = Promise.resolve();

/** Changes one client's plans; newest logged first, capped. */
export async function changePlans(slug: string, f: (plans: Plan[]) => Plan[]): Promise<void> {
  const run = queue.then(async () => {
    const tidy = (list: Plan[]) => f(list).sort((a, b) => b.at - a.at).slice(0, KEEP);
    if (hasRedis()) {
      const raw: string | null = await redis(["HGET", HASH, slug]);
      await redis(["HSET", HASH, slug, JSON.stringify(tidy(raw ? JSON.parse(raw) : []))]);
      return;
    }
    const all = (await readJsonFile<Plans>(FILE)) ?? {};
    all[slug] = tidy(all[slug] ?? []);
    await writeJsonFile(FILE, all);
  });
  queue = run.catch(() => {});
  await run;
}
