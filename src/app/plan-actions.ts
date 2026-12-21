"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { addDays, todayLocal } from "@/lib/dates";
import type { Plan, PlanKind } from "@/lib/plans-shared";
import { changePlans } from "@/lib/plans";
import { loadSettings } from "@/lib/settings";

type Result = { ok: boolean; message?: string };
const SLUG = /^[a-z0-9-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function known(slug: unknown): Promise<string | null> {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  const s = await loadSettings();
  return s.clients.some((c) => c.slug === slug) ? slug : null;
}

/**
 * Logs a planned change. `back` is the first day back to normal (what people say: "off till the
 * 4th"), so the plan's last day is the day before.
 */
export async function addPlan(slug: string, input: { kind: PlanKind; from: string; back?: string; pct?: number; note?: string }): Promise<Result> {
  const s = await known(slug);
  if (!s) return { ok: false, message: "Unknown client." };
  const kind = input.kind;
  if (!["off", "budget", "note"].includes(kind)) return { ok: false, message: "Pick what's changing." };
  const from = DATE.test(input.from ?? "") ? input.from : todayLocal();
  const back = input.back && DATE.test(input.back) ? input.back : undefined;
  if (back && back <= from) return { ok: false, message: "“Back to normal on” has to be after the start date." };
  const note = (input.note ?? "").trim().slice(0, 120) || undefined;
  if (kind === "note" && !note) return { ok: false, message: "Write the note." };
  let pct: number | undefined;
  if (kind === "budget") {
    pct = Math.round(Number(input.pct));
    if (!(pct >= 1 && pct <= 99)) return { ok: false, message: "Budget share must be between 1 and 99%." };
  }
  const plan: Plan = { id: randomUUID().slice(0, 8), kind, from, ...(back ? { until: addDays(back, -1) } : {}), ...(pct ? { pct } : {}), ...(note ? { note } : {}), at: Date.now() };
  try {
    await changePlans(s, (list) => [plan, ...list]);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}

/** Ends a plan today (back to normal tomorrow), or deletes it if it hasn't started yet. */
export async function endPlan(slug: string, id: string): Promise<Result> {
  const s = await known(slug);
  if (!s) return { ok: false, message: "Unknown client." };
  const today = todayLocal();
  try {
    await changePlans(s, (list) =>
      list.flatMap((p) => (p.id !== id ? [p] : p.from > today ? [] : [{ ...p, until: p.until && p.until < today ? p.until : today }])),
    );
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}

/** Removes a plan entirely (logged by mistake). */
export async function deletePlan(slug: string, id: string): Promise<Result> {
  const s = await known(slug);
  if (!s) return { ok: false, message: "Unknown client." };
  try {
    await changePlans(s, (list) => list.filter((p) => p.id !== id));
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
