"use server";

import { refresh } from "next/cache";
import { writeClientSummary } from "@/lib/summary";

const SLUG = /^[a-z0-9-]{1,64}$/;

/** Writes this client's weekly summary (Grok, Claude or built in). An AI takes 10–40 seconds. */
export async function writeSummaryAction(slug: string): Promise<{ ok: boolean; message?: string }> {
  if (typeof slug !== "string" || !SLUG.test(slug)) return { ok: false, message: "Unknown client." };
  if (process.env.NODE_ENV === "production" && !process.env.DASHBOARD_PASSWORD && process.env.ALLOW_OPEN_SETTINGS !== "true") {
    return { ok: false, message: "Set DASHBOARD_PASSWORD first, so only your team can use this." };
  }
  try {
    await writeClientSummary(slug);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
