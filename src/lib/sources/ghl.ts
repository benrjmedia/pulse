import { errorText } from "../format";
import { addDays } from "../dates";
import type { Appointment, Channel, ClientConfig, DateRange, GhlData, Lead, OppStatus, Opportunity, PipelineInfo } from "../types";

const BASE = "https://services.leadconnectorhq.com";

/** Each sub-account uses its own Private Integration token: GHL_TOKEN_<SLUG>. */
export function ghlTokenEnvName(slug: string): string {
  return `GHL_TOKEN_${slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export async function ghl(
  token: string,
  path: string,
  opts: { method?: string; query?: Record<string, string | number | undefined>; body?: unknown; version?: string } = {},
): Promise<any> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Version: opts.version ?? "2021-07-28",
        Accept: "application/json",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      continue;
    }
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text.slice(0, 200) };
    }
    if (!res.ok) {
      const msg = Array.isArray(json.message) ? json.message.join(", ") : json.message;
      throw new Error(`GHL ${path}: ${res.status} ${msg ?? ""}`.trim());
    }
    return json;
  }
}

// ---------- attribution ----------

type Attribution = Record<string, any>;

/** Decide which ad channel a GHL contact came from, using its first-touch attribution. */
export function classifyContact(c: any): { channel: Channel; sourceLabel: string; campaignRef?: string } {
  const attrs: Attribution[] = c.attributions?.length
    ? c.attributions
    : [c.attributionSource, c.lastAttributionSource].filter(Boolean);
  const a: Attribution = attrs.find((x) => x?.isFirst) ?? attrs[0] ?? {};

  const utmSource = String(a.utmSource ?? "").toLowerCase();
  const utmMedium = String(a.utmMedium ?? "").toLowerCase();
  const source = String(c.source ?? "").toLowerCase();
  const session = String(a.sessionSource ?? "").toLowerCase();
  const medium = String(a.medium ?? "").toLowerCase();

  const paidMedium = /cpc|ppc|paid|ads?$/.test(utmMedium) || utmMedium === "";
  let channel: Channel = "other";
  if (a.gclid || a.gbraid || a.wbraid || session === "paid search" ||
      (/google|adwords|gads/.test(utmSource) && paidMedium) || /google ads|adwords/.test(source)) {
    channel = "google";
  } else if (a.fbclid || a.fbc || session === "paid social" ||
      /^(facebook|fb|instagram|ig|meta)/.test(utmSource) ||
      /facebook|instagram|fb lead|meta/.test(source) || /facebook|instagram/.test(medium)) {
    channel = "meta";
  }

  const sourceLabel =
    c.source ||
    [a.utmSource, a.utmMedium].filter(Boolean).join(" / ") ||
    a.sessionSource ||
    (a.referrer ? new URL(a.referrer, "https://x").hostname : "") ||
    (channel === "google" ? "Google Ads" : channel === "meta" ? "Meta Ads" : "Unknown");
  const campaignRef = a.campaignId || a.utmCampaign || a.campaign || undefined;
  return { channel, sourceLabel, campaignRef: campaignRef ? String(campaignRef) : undefined };
}

function contactName(c: any): string {
  const full = [c.firstName ?? c.firstNameRaw, c.lastName ?? c.lastNameRaw].filter(Boolean).join(" ");
  return c.contactName || c.name || full || c.email || c.phone || "Unknown";
}

// ---------- fetchers ----------

const MAX_PAGES = 50;

/** Run fn over items, at most `limit` at a time (GHL allows ~100 requests per 10s per location). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const n = i++;
      out[n] = await fn(items[n]);
    }
  });
  await Promise.all(workers);
  return out;
}

const pageNumbers = (total: number, size: number) =>
  Array.from({ length: Math.min(Math.ceil(total / size), MAX_PAGES) - 1 }, (_, k) => k + 2);

async function fetchLeads(token: string, locationId: string, range: DateRange): Promise<Lead[]> {
  // Pad by a day either side for timezone differences; exact local-date filtering happens in metrics.
  const gt = addDays(range.since, -1) + "T00:00:00.000Z";
  const lt = addDays(range.until, 1) + "T23:59:59.999Z";
  const search = (page: number) =>
    ghl(token, "/contacts/search", {
      method: "POST",
      body: {
        locationId,
        page,
        pageLimit: 100,
        filters: [{ field: "dateAdded", operator: "range", value: { gt, lt } }],
        sort: [{ field: "dateAdded", direction: "desc" }],
      },
    });
  const first = await search(1);
  const contacts: any[] = [...(first.contacts ?? [])];
  const total = Number(first.total) || 0;
  if (contacts.length === 100 && total > 100) {
    const rest = await mapLimit(pageNumbers(total, 100), 5, (p) => search(p).then((j) => j.contacts ?? []));
    contacts.push(...rest.flat());
  } else if (contacts.length === 100) {
    // No total in the response: page through one at a time.
    for (let page = 2; page <= MAX_PAGES; page++) {
      const batch: any[] = (await search(page)).contacts ?? [];
      contacts.push(...batch);
      if (batch.length < 100) break;
    }
  }
  const seen = new Set<string>();
  return contacts
    .filter((c) => c.dateAdded && c.dateAdded >= gt && c.dateAdded <= lt && !seen.has(c.id) && seen.add(c.id))
    .map((c) => ({
      id: c.id,
      name: contactName(c),
      phone: c.phone ?? undefined,
      email: c.email ?? undefined,
      createdAt: c.dateAdded,
      ...classifyContact(c),
    }));
}

async function fetchOpportunities(token: string, locationId: string): Promise<{ opportunities: Opportunity[]; pipelines: PipelineInfo[] }> {
  const { pipelines: raw = [] } = await ghl(token, "/opportunities/pipelines", { query: { locationId } });
  const stages = new Map<string, { pipeline: string; stage: string; index: number }>();
  const pipelines: PipelineInfo[] = [];
  for (const p of raw) {
    const ordered = [...(p.stages ?? [])].sort((a: any, b: any) => (a.position ?? 0) - (b.position ?? 0));
    ordered.forEach((s: any, i: number) => stages.set(s.id, { pipeline: p.name, stage: s.name, index: i }));
    pipelines.push({ name: p.name, stages: ordered.map((s: any) => String(s.name)) });
  }

  const search = (query: Record<string, string | number | undefined>) =>
    ghl(token, "/opportunities/search", { query: { location_id: locationId, status: "all", limit: 100, ...query } });
  const first = await search({});
  const out: any[] = [...(first.opportunities ?? [])];
  const total = Number(first.meta?.total) || 0;
  if (out.length === 100) {
    // Fetch the remaining pages in parallel by page number. If the API ignores the page
    // number (page 2 repeats page 1), fall back to following the cursor one page at a time.
    const rest = total > 100
      ? await mapLimit(pageNumbers(total, 100), 5, (p) => search({ page: p }).then((j) => j.opportunities ?? []))
      : [];
    const firstIds = new Set(out.map((o) => o.id));
    if (rest.length && rest[0].length && !rest[0].some((o: any) => firstIds.has(o.id))) {
      out.push(...rest.flat());
    } else {
      let meta = first.meta;
      for (let page = 1; page < MAX_PAGES && meta?.startAfterId; page++) {
        const json = await search({ startAfter: meta.startAfter != null ? String(meta.startAfter) : undefined, startAfterId: meta.startAfterId });
        const batch: any[] = json.opportunities ?? [];
        out.push(...batch);
        if (batch.length < 100) break;
        meta = json.meta;
      }
    }
  }
  const seen = new Set<string>();
  const opportunities = out.filter((o) => o?.id && !seen.has(o.id) && seen.add(o.id)).map((o): Opportunity => {
    const s = stages.get(o.pipelineStageId);
    return {
      id: o.id,
      contactId: o.contactId ?? o.contact?.id,
      name: o.name ?? o.contact?.name ?? "Untitled",
      status: (o.status ?? "open") as OppStatus,
      value: Number(o.monetaryValue) || 0,
      pipeline: s?.pipeline ?? "Pipeline",
      stage: s?.stage ?? "Unknown stage",
      stageIndex: s?.index ?? 0,
      createdAt: o.createdAt,
      lastStageChangeAt: o.lastStageChangeAt ?? o.updatedAt,
      lastStatusChangeAt: o.lastStatusChangeAt,
    };
  });
  return { opportunities, pipelines };
}

async function fetchAppointments(token: string, locationId: string, range: DateRange): Promise<Appointment[]> {
  const { calendars = [] } = await ghl(token, "/calendars/", { query: { locationId }, version: "2021-04-15" });
  // Leads in the range may book a few weeks ahead, so look past the end of the range.
  const startTime = Date.parse(addDays(range.since, -1) + "T00:00:00Z");
  const endTime = Date.parse(addDays(range.until, 45) + "T23:59:59Z");
  const results = await Promise.all(
    calendars.slice(0, 25).map((cal: any) =>
      ghl(token, "/calendars/events", {
        query: { locationId, calendarId: cal.id, startTime, endTime },
        version: "2021-04-15",
      }).then((j) => j.events ?? []),
    ),
  );
  return results.flat().map((e: any) => ({
    id: e.id,
    contactId: e.contactId,
    startTime: new Date(e.startTime).toISOString(),
    status: String(e.appointmentStatus ?? e.status ?? "new").toLowerCase(),
  }));
}

export type GhlActivity = Pick<GhlData, "leads" | "appointments" | "status">;
export type GhlPipeline = Pick<GhlData, "opportunities" | "pipelines" | "status">;

const notConnected = { state: "off" as const, message: "Add the GHL location ID and token in Settings" };

/** Leads and appointments for one date range. */
export async function fetchGhlActivity(client: ClientConfig, range: DateRange, token: string | undefined): Promise<GhlActivity> {
  if (!client.ghlLocationId || !token) return { leads: [], appointments: [], status: notConnected };
  try {
    const [leads, appointments] = await Promise.all([
      fetchLeads(token, client.ghlLocationId, range),
      fetchAppointments(token, client.ghlLocationId, range),
    ]);
    return { leads, appointments, status: { state: "live" } };
  } catch (e) {
    return { leads: [], appointments: [], status: { state: "error", message: errorText(e) } };
  }
}

/** Every opportunity in the sub-account. The same for any date range, so it's fetched once. */
export async function fetchGhlPipeline(client: ClientConfig, token: string | undefined): Promise<GhlPipeline> {
  if (!client.ghlLocationId || !token) return { opportunities: [], pipelines: [], status: notConnected };
  try {
    return { ...(await fetchOpportunities(token, client.ghlLocationId)), status: { state: "live" } };
  } catch (e) {
    return { opportunities: [], pipelines: [], status: { state: "error", message: errorText(e) } };
  }
}
