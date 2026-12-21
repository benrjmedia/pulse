"use server";

import { refresh } from "next/cache";
import { newShareVersion } from "@/lib/settings";
import { resetViews } from "@/lib/views";

/** Replaces a client's lead report link; the old one stops working straight away. */
export async function newReportLink(slug: string): Promise<{ ok: boolean; message?: string }> {
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,64}$/i.test(slug)) return { ok: false, message: "Unknown client." };
  if (process.env.NODE_ENV === "production" && !process.env.DASHBOARD_PASSWORD && process.env.ALLOW_OPEN_SETTINGS !== "true") {
    return { ok: false, message: "Set DASHBOARD_PASSWORD first, so only your team can change links." };
  }
  try {
    await newShareVersion(slug);
    await resetViews(slug);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
