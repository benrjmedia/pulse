import { errorText } from "../format";
import { addDays } from "../dates";
import type { Appointment, Channel, ClientConfig, DateRange, GhlData, Lead, OppStatus, Opportunity } from "../types";

const BASE = "https://services.leadconnectorhq.com";

/** Each sub-account uses its own Private Integration token: GHL_TOKEN_<SLUG>. */
export function ghlTokenEnvName(slug: string): string {
  return `GHL_TOKEN_${slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

async function ghl(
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

async function fetchLeads(token: string, locationId: string, range: DateRange): Promise<Lead[]> {
  // Pad by a day either side for timezone differences; exact local-date filtering happens in metrics.
  const gt = addDays(range.since, -1) + "T00:00:00.000Z";
  const lt = addDays(range.until, 1) + "T23:59:59.999Z";
  const contacts: any[] = [];
  for (let page = 1; page <= 30; page++) {
    const json = await ghl(token, "/contacts/search", {
      method: "POST",
      body: {
        locationId,
        page,
        pageLimit: 100,
        filters: [{ field: "dateAdded", operator: "range", value: { gt, lt } }],
        sort: [{ field: "dateAdded", direction: "desc" }],
      },
    });
    const batch: any[] = json.contacts ?? [];
    contacts.push(...batch);
    if (batch.length < 100) break;
  }
  return contacts
    .filter((c) => c.dateAdded && c.dateAdded >= gt && c.dateAdded <= lt)
    .map((c) => ({
      id: c.id,
      name: contactName(c),
      phone: c.phone ?? undefined,
      email: c.email ?? undefined,
      createdAt: c.dateAdded,
      ...classifyContact(c),
    }));
}

async function fetchOpportunities(token: string, locationId: string): Promise<Opportunity[]> {
  const { pipelines = [] } = await ghl(token, "/opportunities/pipelines", { query: { locationId } });
  const stages = new Map<string, { pipeline: string; stage: string; index: number }>();
  for (const p of pipelines) {
    (p.stages ?? []).forEach((s: any, i: number) =>
      stages.set(s.id, { pipeline: p.name, stage: s.name, index: s.position ?? i }),
    );
  }

  const out: any[] = [];
  let startAfter: string | undefined;
  let startAfterId: string | undefined;
  for (let page = 0; page < 30; page++) {
    const json = await ghl(token, "/opportunities/search", {
      query: { location_id: locationId, status: "all", limit: 100, startAfter, startAfterId },
    });
    const batch: any[] = json.opportunities ?? [];
    out.push(...batch);
    startAfter = json.meta?.startAfter != null ? String(json.meta.startAfter) : undefined;
    startAfterId = json.meta?.startAfterId;
    if (batch.length < 100 || !startAfterId) break;
  }

  return out.map((o) => {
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

export async function fetchGhl(client: ClientConfig, range: DateRange): Promise<GhlData> {
  const token = process.env[ghlTokenEnvName(client.slug)];
  if (!client.ghlLocationId || !token) {
    return {
      leads: [],
      opportunities: [],
      appointments: [],
      status: { state: "off", message: `Set ghlLocationId and ${ghlTokenEnvName(client.slug)}` },
    };
  }
  try {
    const [leads, opportunities, appointments] = await Promise.all([
      fetchLeads(token, client.ghlLocationId, range),
      fetchOpportunities(token, client.ghlLocationId),
      fetchAppointments(token, client.ghlLocationId, range),
    ]);
    return { leads, opportunities, appointments, status: { state: "live" } };
  } catch (e) {
    return {
      leads: [],
      opportunities: [],
      appointments: [],
      status: { state: "error", message: errorText(e) },
    };
  }
}
