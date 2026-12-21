"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runDigest } from "@/lib/digest";
import {
  deleteClient, FIELDS, loadSettings, saveClient, saveSection, SECTIONS, slugify, type Section,
} from "@/lib/settings";
import { testAi } from "@/lib/summary";
import { testClient, testGoogle, testMeta, type TestResult } from "@/lib/testers";
import type { ClientConfig } from "@/lib/types";

export interface FormState {
  ok?: boolean;
  message?: string;
  results?: TestResult[];
  values?: Record<string, string>;
  saved?: boolean;
  at?: number;
}

/** Don't let anyone store tokens on an open, public deployment. */
function blocked(): string | null {
  if (process.env.NODE_ENV === "production" && !process.env.DASHBOARD_PASSWORD && process.env.ALLOW_OPEN_SETTINGS !== "true") {
    return "Set DASHBOARD_PASSWORD in the environment first, so only your team can open this page.";
  }
  return null;
}

export async function connectionAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const raw = fd.get("section");
  const section: Section = SECTIONS.includes(raw as Section) ? (raw as Section) : "meta";
  const fields = FIELDS[section];
  const values: Record<string, string> = {};
  for (const f of fields) values[f.key] = String(fd.get(f.key) ?? "").trim();

  if (fd.get("intent") === "test") {
    const current = (await loadSettings())[section] as Record<string, string | undefined>;
    const merged = { ...current };
    for (const [k, v] of Object.entries(values)) if (v) merged[k] = v;
    if (section === "digest") {
      if (!merged.slackWebhookUrl && !merged.webhookUrl) return { ok: false, message: "Add a webhook URL first.", at: Date.now() };
      const { results } = await runDigest(merged);
      return { ok: results.every((r) => r.ok), results, at: Date.now() };
    }
    const r = section === "meta" ? await testMeta(merged) : section === "ai" ? await testAi(merged) : await testGoogle(merged);
    return { ok: r.ok, message: r.message, at: Date.now() };
  }

  const stop = blocked();
  if (stop) return { ok: false, message: stop, at: Date.now() };
  const clear = fields.filter((f) => fd.get(`clear_${f.key}`) === "on").map((f) => f.key);
  try {
    await saveSection(section, values, clear);
  } catch (e) {
    return { ok: false, message: (e as Error).message, at: Date.now() };
  }
  refresh();
  return { ok: true, saved: true, message: "Saved.", at: Date.now() };
}

export async function clientAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const values: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$") && k !== "ghlToken") values[k] = v;
  const fail = (message: string): FormState => ({ ok: false, message, values, at: Date.now() });
  const originalSlug = str("originalSlug") || undefined;
  const intent = str("intent");

  if (intent === "delete" && originalSlug) {
    const stop = blocked();
    if (stop) return fail(stop);
    try {
      await deleteClient(originalSlug);
    } catch (e) {
      return fail((e as Error).message);
    }
    revalidatePath("/", "layout");
    redirect("/settings?deleted=1");
  }

  const name = str("name");
  if (!name) return fail("Give the client a name.");
  const slug = originalSlug ?? slugify(str("slug") || name);
  if (!slug || slug === "new") return fail("Pick a different name or slug.");

  const num = (k: string, scale = 1) => {
    const v = str(k).replace(/[,£$€%\s]/g, "");
    if (!v) return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n * scale : NaN;
  };
  const targets = {
    cpl: num("cpl"),
    monthlyBudget: num("monthlyBudget"),
    bookingRate: num("bookingRate", 0.01),
    showRate: num("showRate", 0.01),
    minRoas: num("minRoas"),
  };
  if (!targets.cpl) return fail("Target cost per lead must be a number above 0.");
  if (Object.values(targets).some((v) => Number.isNaN(v))) return fail("Targets must be plain numbers, e.g. 40 or 3000.");

  const currency = (str("currency") || "GBP").toUpperCase();
  try {
    new Intl.NumberFormat("en-GB", { style: "currency", currency });
  } catch {
    return fail(`"${currency}" isn't a currency code. Use GBP, EUR, USD and so on.`);
  }

  let bookedStage: ClientConfig["bookedStage"];
  if (str("bookedStage")) {
    try {
      const o = JSON.parse(str("bookedStage"));
      if (o?.pipeline && o?.stage) bookedStage = { pipeline: String(o.pipeline), stage: String(o.stage) };
    } catch {
      return fail("Pick the booked stage from the list.");
    }
  }

  // Pipelines: the ones shown in Settings minus the ticked ones. None shown (GHL not loaded): keep what was saved.
  let ignoredPipelines: string[] | undefined;
  let shown: unknown = null;
  try {
    shown = JSON.parse(str("pipelinesShown") || "null");
  } catch {}
  if (Array.isArray(shown) && shown.length) {
    const used = new Set(fd.getAll("usePipeline").map(String));
    ignoredPipelines = shown.map(String).filter((n) => !used.has(n));
  } else if (originalSlug) {
    ignoredPipelines = (await loadSettings()).clients.find((c) => c.slug === originalSlug)?.ignoredPipelines;
  }

  const client: ClientConfig = JSON.parse(
    JSON.stringify({
      slug,
      name,
      demo: fd.get("demo") === "on" ? true : undefined,
      currency,
      metaAdAccountId: str("metaAdAccountId") || undefined,
      googleAdsCustomerId: str("googleAdsCustomerId") || undefined,
      ghlLocationId: str("ghlLocationId") || undefined,
      bookedStage,
      ignoredPipelines,
      contactName: str("contactName") || undefined,
      contactPhone: str("contactPhone").replace(/[^\d+]/g, "") || undefined,
      updateEvery: (["0", "1", "2"].includes(str("updateEvery")) ? Number(str("updateEvery")) : 2) as 0 | 1 | 2,
      targets,
    }),
  );

  if (intent === "test") {
    const s = await loadSettings();
    const token = str("ghlToken") || (originalSlug ? s.ghlTokens[originalSlug] : undefined);
    const results = await testClient(client, s.meta, s.google, token);
    return { results, values, at: Date.now() };
  }

  const stop = blocked();
  if (stop) return fail(stop);
  try {
    await saveClient(client, { originalSlug, ghlToken: str("ghlToken"), clearGhlToken: fd.get("clearGhlToken") === "on" });
  } catch (e) {
    return fail((e as Error).message);
  }
  revalidatePath("/", "layout");
  redirect(`/settings?saved=${encodeURIComponent(name)}`);
}
