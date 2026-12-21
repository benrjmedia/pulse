/**
 * The morning digest: each client's fix-now items as a message for Slack and, through a
 * Make.com / Zapier webhook, WhatsApp. Sent by the weekday cron and the Settings "Send test".
 */
import "server-only";
import { getAllReports } from "./data";
import { RANGE_OPTIONS } from "./dates";
import { leadWork } from "./bump";
import { errorText } from "./format";
import { byPriority, firstStep, mergeConnectionErrors } from "./priorities";
import type { DigestCreds } from "./settings";
import { todoFor, type Todos } from "./todo-shared";
import { getTodos } from "./todos";
import { TIMEZONE } from "./dates";
import { readSummaries, writeAllSummaries } from "./summary";
import type { ClientReport, Direction, RangeKey, WeeklySummary } from "./types";
import { isThisWeek, lastOf, launchDay, type ActivityLog } from "./activity-shared";
import { getActivity } from "./activity";
import { addDays, todayLocal } from "./dates";
import { updateStatus } from "./updates";
import { planLabel, planOn, relevantPlans } from "./plans-shared";

export const DIGEST_RANGE: RangeKey = "30d";
const MAX_PER_CLIENT = 3;

export interface DigestClient {
  slug: string;
  name: string;
  health: ClientReport["health"];
  fixNow: Direction[];
  /** Best "this week" item, shown when there's nothing to fix now. */
  next?: Direction;
  /** Platforms whose connection is failing for this client (listed under Connections). */
  broken: string[];
  /** Planned changes running now or starting this week: "Ads off until Sun 3 Jan, back Mon 4 Jan · Christmas". */
  plans?: string[];
  /** Platforms that didn't refresh, so their numbers are older: "GHL (data from Sun 22:41)". */
  old?: string[];
  more: number;
  /** Monday only: the summary's headline for the week and the first thing to do. */
  summary?: { headline: string; firstAction?: string };
}

/** A client whose leads are waiting on them: the team should bump them today. */
export interface DigestBump {
  slug: string;
  name: string;
  noReply: number;
  waiting: number;
  within5: number | null;
}

export interface Digest {
  date: string;
  rangeLabel: string;
  fixNow: number;
  connections: Direction[];
  clients: DigestClient[];
  /** Clients with leads from the last 7 days still waiting on them, most unanswered first. */
  bump: DigestBump[];
  /** Clients due a "we're on it" update today. */
  updatesDue: { slug: string; name: string }[];
  /** On Friday: clients with ads running and no new ads marked launched this week. */
  launch: { slug: string; name: string }[];
  url?: string;
}

export function appUrl(): string | undefined {
  const u = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  return u ? u.replace(/\/$/, "") : undefined;
}

const when = (at?: number) =>
  at ? new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE }).format(new Date(at)) : "earlier";

const HEALTH_ORDER = { at_risk: 0, attention: 1, on_track: 2 } as const;

/** Lead handling is judged on the last 7 days, whatever range the rest of the digest covers. */
export const BUMP_RANGE = "7d";

export function buildDigest(
  reports: ClientReport[],
  todos: Todos = {},
  summaries: Record<string, WeeklySummary> = {},
  /** The same clients over BUMP_RANGE, for "Bump today". Leave out to skip that list. */
  week: ClientReport[] = [],
  /** The team's activity, for client updates due and Friday launches. Leave out to skip both. */
  activity?: ActivityLog,
  today = todayLocal(),
): Digest {
  // Leave out what the team has marked done or snoozed; name whoever's on the rest.
  const all = mergeConnectionErrors(reports.flatMap((r) => r.directions))
    .map((d) => ({ d, t: todoFor(todos, d) }))
    .filter(({ t }) => !t.hidden)
    .map(({ d, t }) => (t.owner ? { ...d, title: `${d.title} (${t.owner})` } : d));
  const connections = all.filter((d) => d.id.startsWith("source-")).sort(byPriority);
  const clients: DigestClient[] = reports
    .map((r) => {
      const mine = all
        .filter((d) => !d.id.startsWith("source-") && d.clientSlug === r.client.slug && d.severity !== "info")
        .sort(byPriority);
      const fixNow = mine.filter((d) => d.severity === "critical");
      const shown = fixNow.slice(0, MAX_PER_CLIENT);
      const next = shown.length ? undefined : mine[0];
      const broken = (["meta", "google", "ghl"] as const)
        .filter((k) => r.sources[k].state === "error")
        .map((k) => ({ meta: "Meta", google: "Google Ads", ghl: "GHL" })[k]);
      const soon = relevantPlans(r.plans, today, 0);
      const plans = [...soon.now, ...soon.next.filter((p) => p.from <= addDays(today, 7))].map((p) => planLabel(p, today));
      const old = (["meta", "google", "ghl"] as const)
        .filter((k) => r.sources[k].state === "live" && r.sources[k].refreshFailed)
        .map((k) => `${({ meta: "Meta", google: "Google Ads", ghl: "GHL" })[k]} (data from ${when(r.sources[k].fetchedAt)})`);
      const ws = summaries[r.client.slug];
      return {
        slug: r.client.slug, name: r.client.name, health: r.health, fixNow: shown, next, broken, ...(old.length ? { old } : {}),
        ...(plans.length ? { plans } : {}),
        more: mine.length - shown.length - (next ? 1 : 0),
        ...(ws ? { summary: { headline: ws.headline, firstAction: ws.actions[0] } } : {}),
      };
    })
    .sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || b.fixNow.length - a.fixNow.length);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TIMEZONE }).format(new Date());
  const bump: DigestBump[] = week
    .map((r) => ({ slug: r.client.slug, name: r.client.name, ...leadWork(r) }))
    .filter((b) => b.noReply > 0 || b.waiting >= 3)
    .sort((a, b) => b.noReply - a.noReply || b.waiting - a.waiting)
    .map(({ slug, name, noReply, waiting, within5 }) => ({ slug, name, noReply, waiting, within5 }));
  const named = (r: ClientReport) => ({ slug: r.client.slug, name: r.client.name });
  const updatesDue = activity ? reports.filter((r) => updateStatus(r.client, activity[r.client.slug], today, r.plans).due).map(named) : [];
  const launch =
    activity && today === launchDay(today)
      ? reports
          .filter((r) => {
            const plan = planOn(r.plans, today);
            return (r.adsRunning.meta || r.adsRunning.google) && !plan.off && !plan.budget && !isThisWeek(lastOf(activity[r.client.slug], "launch")?.at ?? 0, today);
          })
          .map(named)
      : [];
  return {
    date,
    updatesDue,
    launch,
    rangeLabel: RANGE_OPTIONS.find((o) => o.key === DIGEST_RANGE)!.label.toLowerCase(),
    fixNow: all.filter((d) => d.severity === "critical").length,
    connections,
    clients,
    bump,
    url: appUrl(),
  };
}

/** "13 with no reply, 18 waiting for a call" */
function bumpLine(b: DigestBump): string {
  const parts: string[] = [];
  if (b.noReply) parts.push(`${b.noReply} with no reply`);
  parts.push(`${b.waiting} waiting for a call`);
  if (b.within5 != null && b.within5 < 0.5) parts.push(`${Math.round(b.within5 * 100)}% answered in 5 min`);
  return parts.join(", ");
}

/** First sentence of the action, reworded to make sense outside the page. */
type Style = "whatsapp" | "slack";

export function digestText(d: Digest, style: Style): string {
  const esc = (s: string) => (style === "slack" ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : s);
  const link = (path: string, text: string) => (style === "slack" && d.url ? `<${d.url}${path}|${esc(text)}>` : esc(text));
  const lines: string[] = [];
  lines.push(`*Pulse · ${d.date}*`);
  lines.push(`${d.clients.length} client${d.clients.length === 1 ? "" : "s"} · ${d.fixNow ? `${d.fixNow} thing${d.fixNow === 1 ? "" : "s"} to fix now` : "nothing urgent"} · ${d.rangeLabel}`);

  if (d.connections.length) {
    lines.push("", "⚠️ *Connections*");
    for (const c of d.connections) {
      const who = (c.clients ?? [{ slug: c.clientSlug, name: c.clientName }]).map((x) => x.name).join(", ");
      lines.push(`• ${esc(c.title)}: ${esc(who)}`);
      lines.push(`   ↳ ${esc(firstStep(c))}`);
    }
  }

  if (d.bump.length) {
    lines.push("", "📞 *Bump today* · leads from the last 7 days waiting on the client");
    for (const b of d.bump) lines.push(`• ${style === "slack" ? `*${link(`/clients/${b.slug}#bump`, b.name)}*` : `*${esc(b.name)}*`}: ${bumpLine(b)}`);
    if (style === "whatsapp" && d.url) lines.push(`   ↳ Open the client in Pulse and tap Bump`);
  }

  if (d.launch.length) {
    lines.push("", `🚀 *Launch day* · new ads go live today: ${esc(d.launch.map((c) => c.name).join(", "))}`);
  }
  if (d.updatesDue.length) {
    lines.push("", `💬 *Client updates due*: ${esc(d.updatesDue.map((c) => c.name).join(", "))}`);
    lines.push(`   ↳ ${style === "slack" && d.url ? link("/today#updates", "Open Today in Pulse") : "Open Today in Pulse"} to send them`);
  }

  for (const c of d.clients) {
    const icon = c.health === "at_risk" ? "🔴" : c.health === "attention" ? "🟠" : "✅";
    const label = c.health === "at_risk" ? "at risk" : c.health === "attention" ? "needs attention" : "on track";
    lines.push("", `${icon} *${link(`/clients/${c.slug}`, c.name)}* · ${label}`);
    for (const p of c.plans ?? []) lines.push(`🗓️ ${esc(p)}`);
    if (c.summary) {
      lines.push(`📝 ${esc(c.summary.headline)}`);
      if (c.summary.firstAction) lines.push(`   ↳ ${esc(c.summary.firstAction)}`);
    }
    if (c.broken.length) lines.push(`• ${c.broken.join(" and ")} data missing: see Connections above`);
    if (c.old?.length) lines.push(`• Couldn't refresh ${c.old.join(" and ")}, so those numbers are older`);
    for (const f of c.fixNow) {
      lines.push(`• ${esc(f.title)}`);
      lines.push(`   ↳ ${esc(firstStep(f))}`);
    }
    if (c.next) lines.push(`• This week: ${esc(c.next.title)}`);
    if (c.more > 0) lines.push(`   _+${c.more} more in Pulse_`);
  }

  if (d.url) lines.push("", style === "slack" ? `<${d.url}|Open Pulse>` : `Open Pulse: ${d.url}`);
  return lines.join("\n");
}

/** Subject line for an email copy of the digest. */
export function digestSubject(d: Digest): string {
  const bump = d.bump.length ? ` · ${d.bump.length} client${d.bump.length === 1 ? "" : "s"} to bump` : "";
  return `Pulse · ${d.date} · ${d.fixNow ? `${d.fixNow} thing${d.fixNow === 1 ? "" : "s"} to fix now` : "nothing urgent"}${bump}`;
}

/** The digest as a simple HTML email body (inline styles, so it survives email clients and GHL). */
export function digestHtml(d: Digest): string {
  const h = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const grey = "color:#5f6368";
  const item = (title: string, step?: string) =>
    `<li style="margin:0 0 6px">${h(title)}${step ? `<br><span style="${grey}">↳ ${h(step)}</span>` : ""}</li>`;
  const list = (items: string[]) => (items.length ? `<ul style="margin:4px 0 0;padding-left:20px">${items.join("")}</ul>` : "");
  const out: string[] = [];
  out.push(`<h2 style="margin:0 0 4px;font-size:18px">Pulse · ${h(d.date)}</h2>`);
  out.push(
    `<p style="margin:0;${grey}">${d.clients.length} client${d.clients.length === 1 ? "" : "s"} · ${
      d.fixNow ? `${d.fixNow} thing${d.fixNow === 1 ? "" : "s"} to fix now` : "nothing urgent"
    } · ${h(d.rangeLabel)}</p>`,
  );
  if (d.connections.length) {
    out.push(`<h3 style="margin:20px 0 0;font-size:15px">⚠️ Connections</h3>`);
    out.push(
      list(
        d.connections.map((c) => {
          const who = (c.clients ?? [{ slug: c.clientSlug, name: c.clientName }]).map((x) => x.name).join(", ");
          return item(`${c.title}: ${who}`, firstStep(c));
        }),
      ),
    );
  }
  if (d.bump.length) {
    out.push(`<h3 style="margin:20px 0 0;font-size:15px">📞 Bump today <span style="font-weight:normal;${grey}">· leads from the last 7 days waiting on the client</span></h3>`);
    out.push(
      list(
        d.bump.map((b) => {
          const name = d.url ? `<a href="${h(`${d.url}/clients/${b.slug}#bump`)}" style="color:#1a73e8;font-weight:bold">${h(b.name)}</a>` : `<b>${h(b.name)}</b>`;
          return `<li style="margin:0 0 6px">${name}: ${h(bumpLine(b))}</li>`;
        }),
      ),
    );
  }
  const todayLink = (section: "launch" | "updates") => (d.url ? `<a href="${h(`${d.url}/today#${section}`)}" style="color:#1a73e8">Open Today</a>` : "");
  if (d.launch.length) {
    out.push(`<h3 style="margin:20px 0 0;font-size:15px">🚀 Launch day <span style="font-weight:normal;${grey}">· new ads go live today</span></h3>`);
    out.push(`<p style="margin:4px 0 0">${h(d.launch.map((c) => c.name).join(", "))}${d.url ? ` · ${todayLink("launch")}` : ""}</p>`);
  }
  if (d.updatesDue.length) {
    out.push(`<h3 style="margin:20px 0 0;font-size:15px">💬 Client updates due</h3>`);
    out.push(`<p style="margin:4px 0 0">${h(d.updatesDue.map((c) => c.name).join(", "))}${d.url ? ` · ${todayLink("updates")} to send them` : ""}</p>`);
  }
  for (const c of d.clients) {
    const icon = c.health === "at_risk" ? "🔴" : c.health === "attention" ? "🟠" : "✅";
    const label = c.health === "at_risk" ? "at risk" : c.health === "attention" ? "needs attention" : "on track";
    const name = d.url ? `<a href="${h(`${d.url}/clients/${c.slug}`)}" style="color:#1a73e8">${h(c.name)}</a>` : h(c.name);
    out.push(`<h3 style="margin:20px 0 0;font-size:15px">${icon} ${name} <span style="font-weight:normal;${grey}">· ${label}</span></h3>`);
    for (const p of c.plans ?? []) out.push(`<p style="margin:4px 0 0">🗓️ ${h(p)}</p>`);
    if (c.summary) {
      out.push(
        `<p style="margin:4px 0 0">📝 ${h(c.summary.headline)}${
          c.summary.firstAction ? `<br><span style="${grey}">↳ ${h(c.summary.firstAction)}</span>` : ""
        }</p>`,
      );
    }
    const items: string[] = [];
    if (c.broken.length) items.push(item(`${c.broken.join(" and ")} data missing: see Connections above`));
    if (c.old?.length) items.push(item(`Couldn't refresh ${c.old.join(" and ")}, so those numbers are older`));
    for (const f of c.fixNow) items.push(item(f.title, firstStep(f)));
    if (c.next) items.push(item(`This week: ${c.next.title}`));
    if (c.more > 0) items.push(`<li style="margin:0;list-style:none;${grey}"><em>+${c.more} more in Pulse</em></li>`);
    out.push(list(items));
  }
  if (d.url) {
    out.push(
      `<p style="margin:24px 0 0"><a href="${h(d.url)}" style="display:inline-block;background:#111;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open Pulse</a></p>`,
    );
  }
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${out.join("")}</div>`;
}

async function post(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}`.trim());
}

export interface SendResult {
  label: string;
  ok: boolean;
  message: string;
}

export async function sendDigest(d: Digest, creds: DigestCreds): Promise<SendResult[]> {
  const out: SendResult[] = [];
  if (creds.slackWebhookUrl) {
    try {
      await post(creds.slackWebhookUrl, { text: digestText(d, "slack"), unfurl_links: false });
      out.push({ label: "Slack", ok: true, message: "Sent." });
    } catch (e) {
      out.push({ label: "Slack", ok: false, message: errorText(e) });
    }
  }
  if (creds.webhookUrl) {
    try {
      await post(creds.webhookUrl, {
        text: digestText(d, "whatsapp"),
        subject: digestSubject(d),
        html: digestHtml(d),
        slackText: digestText(d, "slack"),
        date: d.date,
        fixNow: d.fixNow,
        url: d.url,
        clients: d.clients.map((c) => ({
          name: c.name, health: c.health, fixNow: c.fixNow.map((f) => f.title), summary: c.summary, url: d.url && `${d.url}/clients/${c.slug}`,
        })),
        bump: d.bump.map((b) => ({ ...b, url: d.url && `${d.url}/clients/${b.slug}#bump` })),
      });
      out.push({ label: "Webhook", ok: true, message: "Sent." });
    } catch (e) {
      out.push({ label: "Webhook", ok: false, message: errorText(e) });
    }
  }
  return out;
}

export interface SummaryResult {
  slug: string;
  name: string;
  ok: boolean;
  message?: string;
}

/** True on Mondays in the app's timezone: the digest then carries the weekly summaries. */
export function isSummaryDay(now = new Date()): boolean {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: TIMEZONE }).format(now) === "Mon";
}

/**
 * Build from fresh data and send. Used by the cron and by "Send test".
 * With `weekly`, a new summary is written for every client first and the headlines go in.
 */
export async function runDigest(
  creds: DigestCreds,
  opts: { fresh?: boolean; weekly?: boolean } = {},
): Promise<{ digest: Digest; results: SendResult[]; summaries: SummaryResult[] }> {
  const fresh = opts.fresh ?? true;
  let summaries: SummaryResult[] = [];
  let included: Record<string, WeeklySummary> = {};
  if (opts.weekly) {
    summaries = await writeAllSummaries(fresh);
    const all = await readSummaries();
    // Only this run's summaries: a client whose summary failed doesn't get last week's.
    for (const r of summaries) if (r.ok && all[r.slug]) included[r.slug] = all[r.slug];
  }
  const [reports, week, todos, activity] = await Promise.all([getAllReports(DIGEST_RANGE, fresh), getAllReports(BUMP_RANGE, fresh), getTodos(), getActivity()]);
  const digest = buildDigest(reports, todos, included, week, activity);
  return { digest, results: await sendDigest(digest, creds), summaries };
}
