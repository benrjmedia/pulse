/**
 * When a client opens their lead report link: first and last time, and how often. Shown to the
 * team next to Bump, so you can see whether they looked (and notice if a link gets passed around).
 * Team views (logged in) and link previews (WhatsApp, Slack…) don't count.
 */
import "server-only";
import { cache } from "react";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";

export interface ReportViews {
  first: number;
  last: number;
  count: number;
}
type All = Record<string, ReportViews>;

const HASH = "pulse:views";
const FILE = "views.json";
const BOTS = /whatsapp|facebookexternalhit|facebot|meta-externalagent|slackbot|telegrambot|discordbot|skypeuripreview|twitterbot|linkedinbot|googlebot|bingbot|bot\b|crawler|spider|preview|curl|wget|python-requests|headless/i;

/** True for a request from the team (logged in) or a link-preview bot. */
export function notAClientView(authorization: string | null, userAgent: string | null): boolean {
  if (BOTS.test(userAgent ?? "") || !userAgent) return true;
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password || !authorization?.startsWith("Basic ")) return false;
  try {
    const [u, p] = atob(authorization.slice(6)).split(":");
    return u === (process.env.DASHBOARD_USER || "team") && p === password;
  } catch {
    return false;
  }
}

async function readAll(): Promise<All> {
  try {
    if (hasRedis()) {
      const flat: string[] = (await redis(["HGETALL", HASH])) ?? [];
      const out: All = {};
      for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
      return out;
    }
    return (await readJsonFile<All>(FILE)) ?? {};
  } catch {
    return {};
  }
}

export const getViews = cache(readAll);

let queue: Promise<unknown> = Promise.resolve();

export async function recordView(slug: string): Promise<void> {
  const run = queue.then(async () => {
    const now = Date.now();
    const bump = (v?: ReportViews): ReportViews => ({ first: v?.first ?? now, last: now, count: (v?.count ?? 0) + 1 });
    if (hasRedis()) {
      const raw: string | null = await redis(["HGET", HASH, slug]);
      await redis(["HSET", HASH, slug, JSON.stringify(bump(raw ? JSON.parse(raw) : undefined))]);
      return;
    }
    const all = (await readJsonFile<All>(FILE)) ?? {};
    all[slug] = bump(all[slug]);
    await writeJsonFile(FILE, all);
  });
  queue = run.catch(() => {});
  await run;
}

/** Forget the views, e.g. when the link is replaced with a new one. */
export async function resetViews(slug: string): Promise<void> {
  if (hasRedis()) {
    await redis(["HDEL", HASH, slug]).catch(() => undefined);
    return;
  }
  const all = (await readJsonFile<All>(FILE)) ?? {};
  delete all[slug];
  await writeJsonFile(FILE, all).catch(() => undefined);
}
