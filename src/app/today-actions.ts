"use server";

import { refresh } from "next/cache";
import { changeActivity, isThisWeek, logActivity } from "@/lib/activity";
import { localDate, todayLocal } from "@/lib/dates";
import { loadSettings } from "@/lib/settings";

const SLUG = /^[a-z0-9-]{1,64}$/;

async function known(slug: unknown): Promise<string | null> {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  const s = await loadSettings();
  return s.clients.some((c) => c.slug === slug) ? slug : null;
}

/** Friday launches: mark this week's new ads as live, or take it back. */
export async function setLaunched(slug: string, launched: boolean): Promise<{ ok: boolean; message?: string }> {
  const s = await known(slug);
  if (!s) return { ok: false, message: "Unknown client." };
  try {
    if (launched) await logActivity(s, { kind: "launch" });
    else await changeActivity(s, (log) => log.filter((a) => !(a.kind === "launch" && isThisWeek(a.at))));
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}

/** Client updates: mark today's as sent, or take it back. */
export async function setUpdateSent(slug: string, sent: boolean): Promise<{ ok: boolean; message?: string }> {
  const s = await known(slug);
  if (!s) return { ok: false, message: "Unknown client." };
  try {
    if (sent) {
      const today = todayLocal();
      // One "sent" per day is enough.
      await changeActivity(s, (log) => [{ kind: "update", at: Date.now() }, ...log.filter((a) => !(a.kind === "update" && localDate(a.at) === today))]);
    } else {
      const today = todayLocal();
      await changeActivity(s, (log) => log.filter((a) => !(a.kind === "update" && localDate(a.at) === today)));
    }
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
