import { errorText } from "../format";
import { addDays } from "../dates";
import type {
  Appointment, Channel, ClientConfig, DateRange, FirstReply, GhlData, Lead, OppStatus, Opportunity, PipelineInfo, RepliesData,
} from "../types";

const BASE = "https://services.leadconnectorhq.com";

/** Each sub-account uses its own Private Integration token: GHL_TOKEN_<SLUG>. */
export function ghlTokenEnvName(slug: string): string {
  return `GHL_TOKEN_${slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 1.5 s, 3 s, 6 s, 10 s, with a little jitter so parallel requests don't retry in step. */
const backoff = (attempt: number) => Math.min(10_000, 1500 * 2 ** attempt) + Math.random() * 500;

export async function ghl(
  token: string,
  path: string,
  opts: { method?: string; query?: Record<string, string | number | undefined>; body?: unknown; version?: string } = {},
): Promise<any> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  // GHL allows about 100 requests per 10 seconds per sub-account and has the odd 502/504, so
  // big accounts can hit a limit mid-way: wait and try again, up to 5 times.
  const TRIES = 5;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const last = attempt === TRIES - 1;
    let res: Response;
    try {
      res = await fetch(url, {
        method: opts.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Version: opts.version ?? "2021-07-28",
          Accept: "application/json",
          ...(opts.body ? { "Content-Type": "application/json" } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      if (last) throw e; // network error or timeout
      await sleep(backoff(attempt));
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && !last) {
      const after = Number(res.headers.get("retry-after"));
      await sleep(after > 0 && after <= 30 ? after * 1000 : backoff(attempt));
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
      throw Object.assign(new Error(`GHL ${path}: ${res.status} ${msg ?? ""}`.trim()), { status: res.status });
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

/**
 * What a date range reads from GHL. Leads are padded by a day either side for time zones (exact
 * local-date filtering happens in metrics); appointments run 45 days past the end, since leads
 * book ahead. Used for fetching and for cutting a wider fetch down to one range.
 */
export function activityBounds(range: DateRange) {
  return {
    leadsFrom: addDays(range.since, -1) + "T00:00:00.000Z",
    leadsTo: addDays(range.until, 1) + "T23:59:59.999Z",
    apptFrom: Date.parse(addDays(range.since, -1) + "T00:00:00Z"),
    apptTo: Date.parse(addDays(range.until, 45) + "T23:59:59Z"),
  };
}

/**
 * Leads created in the range, newest first. GHL is read for at most MAX_PAGES pages: past that,
 * `completeFrom` is the oldest lead read, and only leads after it are complete.
 */
async function fetchLeads(token: string, locationId: string, range: DateRange): Promise<{ leads: Lead[]; completeFrom?: string }> {
  const { leadsFrom: gt, leadsTo: lt } = activityBounds(range);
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
  let capped = false;
  if (contacts.length === 100 && total > 100) {
    const rest = await mapLimit(pageNumbers(total, 100), 5, (p) => search(p).then((j) => j.contacts ?? []));
    contacts.push(...rest.flat());
    capped = total > MAX_PAGES * 100;
  } else if (contacts.length === 100) {
    // No total in the response: page through one at a time.
    for (let page = 2; page <= MAX_PAGES; page++) {
      const batch: any[] = (await search(page)).contacts ?? [];
      contacts.push(...batch);
      if (batch.length < 100) break;
      if (page === MAX_PAGES) capped = true;
    }
  }
  const seen = new Set<string>();
  const leads = contacts
    .filter((c) => c.dateAdded && c.dateAdded >= gt && c.dateAdded <= lt && !seen.has(c.id) && seen.add(c.id))
    .map((c) => ({
      id: c.id,
      name: contactName(c),
      phone: c.phone ?? undefined,
      email: c.email ?? undefined,
      createdAt: c.dateAdded,
      ...classifyContact(c),
    }));
  if (!capped || !leads.length) return { leads };
  const oldest = leads.reduce((m, l) => (l.createdAt < m ? l.createdAt : m), leads[0].createdAt);
  return { leads, completeFrom: oldest };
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
  const { apptFrom: startTime, apptTo: endTime } = activityBounds(range);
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

export type GhlActivity = Pick<GhlData, "leads" | "appointments" | "status"> & {
  /** Set when GHL had more leads than Pulse reads: only leads after this time are all there. */
  leadsCompleteFrom?: string;
};
export type GhlPipeline = Pick<GhlData, "opportunities" | "pipelines" | "status">;

const notConnected = { state: "off" as const, message: "Add the GHL location ID and token in Settings" };

/** One range's share of activity fetched for a wider window: the same leads and appointments a direct fetch returns. */
/** Whether `a` holds every lead and appointment of `range`, so slicing gives what a direct fetch would. */
export function coversRange(a: GhlActivity, range: DateRange): boolean {
  return !a.leadsCompleteFrom || activityBounds(range).leadsFrom > a.leadsCompleteFrom;
}

export function sliceActivity(a: GhlActivity, range: DateRange): GhlActivity {
  const b = activityBounds(range);
  return {
    ...a,
    leads: a.leads.filter((l) => l.createdAt >= b.leadsFrom && l.createdAt <= b.leadsTo),
    appointments: a.appointments.filter((x) => {
      const t = Date.parse(x.startTime);
      return t >= b.apptFrom && t <= b.apptTo;
    }),
  };
}

/** Leads and appointments for one date range. */
export async function fetchGhlActivity(client: ClientConfig, range: DateRange, token: string | undefined): Promise<GhlActivity> {
  if (!client.ghlLocationId || !token) return { leads: [], appointments: [], status: notConnected };
  try {
    const [{ leads, completeFrom }, appointments] = await Promise.all([
      fetchLeads(token, client.ghlLocationId, range),
      fetchAppointments(token, client.ghlLocationId, range),
    ]);
    return { leads, appointments, status: { state: "live" }, ...(completeFrom ? { leadsCompleteFrom: completeFrom } : {}) };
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

// ---------- first replies (speed to lead) ----------

export const REPLY_WINDOW_DAYS = 7;
const MAX_MESSAGE_PAGES = 30; // 500 messages a page
const CALL_TYPES = new Set(["TYPE_CALL", "TYPE_CUSTOM_CALL", "TYPE_PHONE"]);
// Conversation messages a lead sees. Email doesn't count: an instant auto-confirmation email would
// hide a slow human reply. Activity notes, comments and form submissions don't count either.
const REPLY_TYPES = new Set([
  ...CALL_TYPES, "TYPE_SMS", "TYPE_WHATSAPP", "TYPE_RCS", "TYPE_CUSTOM_SMS", "TYPE_CUSTOM_PROVIDER_SMS", "TYPE_GROUP_SMS",
  "TYPE_FACEBOOK", "TYPE_FB_MESSENGER", "TYPE_INSTAGRAM", "TYPE_WEBCHAT", "TYPE_LIVE_CHAT", "TYPE_GMB", "TYPE_TIKTOK",
]);
const FAILED = new Set(["failed", "undelivered"]);

export const isScopeError = (e: unknown) => {
  const status = (e as { status?: number }).status;
  return (status === 401 || status === 403) && /scope|not authori[sz]ed/i.test((e as Error).message);
};

/** Cheap check that the token can read conversation messages. */
export async function testGhlMessages(token: string, locationId: string): Promise<void> {
  await ghl(token, "/conversations/messages/export", { query: { locationId, limit: 10 }, version: "2021-04-15" });
}

/**
 * Reads every message in the sub-account since `since` (newest first) and keeps, per contact,
 * the first outbound reply and the first call or team-member message.
 */
export async function fetchGhlReplies(client: ClientConfig, token: string | undefined, now = Date.now()): Promise<RepliesData> {
  let since = new Date(now - REPLY_WINDOW_DAYS * 86_400_000).toISOString();
  if (!client.ghlLocationId || !token) return { since, byContact: {}, status: { state: "off", message: "Connect GHL for this client to measure how fast leads get a reply." } };
  const base = { locationId: client.ghlLocationId, limit: 500, sortBy: "createdAt", sortOrder: "desc" };
  const byContact: Record<string, FirstReply> = {};
  const types: Record<string, number> = {};
  const note = (m: any, at: string) => {
    if (m.direction === "outbound" && m.messageType) types[m.messageType] = (types[m.messageType] ?? 0) + 1;
    if (m.direction !== "outbound" || !m.contactId || !REPLY_TYPES.has(m.messageType)) return;
    const call = CALL_TYPES.has(m.messageType);
    if (!call && FAILED.has(m.status)) return;
    const r = (byContact[m.contactId] ??= {});
    if (!r.first || at < r.first) r.first = at;
    const team = call || m.source === "app" || (!m.source && m.userId);
    if (team && (!r.team || at < r.team)) r.team = at;
  };
  const isoOf = (v: unknown) => {
    const t = typeof v === "number" ? v : Date.parse(String(v));
    return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
  };
  try {
    let cursor: string | undefined;
    let oldest = new Date(now).toISOString();
    // GHL doesn't document the date format; if it rejects ours, page back from the newest instead.
    let dates: Record<string, string> | undefined = { startDate: since, endDate: new Date(now).toISOString() };
    for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
      let json: any;
      try {
        json = await ghl(token, "/conversations/messages/export", { query: { ...base, ...dates, cursor }, version: "2021-04-15" });
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (page > 0 || !dates || (status !== 400 && status !== 422)) throw e;
        dates = undefined;
        json = await ghl(token, "/conversations/messages/export", { query: base, version: "2021-04-15" });
      }
      const batch: any[] = json.messages ?? [];
      let last: string | undefined;
      for (const m of batch) {
        const at = isoOf(m.dateAdded);
        if (!at) continue;
        last = at;
        if (at < since) continue;
        note(m, at);
        if (at < oldest) oldest = at;
      }
      cursor = json.nextCursor || undefined;
      const reachedStart = last !== undefined && last < since;
      if (!cursor || !batch.length || reachedStart) break;
      // Ran out of pages before reaching the start: only judge leads we have the full history for.
      if (page === MAX_MESSAGE_PAGES - 1) since = oldest;
    }
    const outbound = Object.entries(types)
      .map(([type, count]) => ({ type, count, counted: REPLY_TYPES.has(type) }))
      .sort((a, b) => b.count - a.count);
    return { since, byContact, status: { state: "live" }, outbound };
  } catch (e) {
    if (isScopeError(e)) {
      return {
        since, byContact: {},
        status: { state: "off", message: "Give this sub-account's GHL token the conversations/message.readonly scope to measure speed to lead." },
      };
    }
    return { since, byContact: {}, status: { state: "error", message: errorText(e) } };
  }
}
