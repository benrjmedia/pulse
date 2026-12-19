/**
 * The morning digest: each client's fix-now items as a message for Slack and, through a
 * Make.com / Zapier webhook, WhatsApp. Sent by the weekday cron and the Settings "Send test".
 */
import "server-only";
import { getAllReports } from "./data";
import { RANGE_OPTIONS } from "./dates";
import { errorText } from "./format";
import { byPriority, mergeConnectionErrors } from "./priorities";
import type { DigestCreds } from "./settings";
import { todoFor, type Todos } from "./todo-shared";
import { getTodos } from "./todos";
import { TIMEZONE } from "./dates";
import type { ClientReport, Direction, RangeKey } from "./types";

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
  more: number;
}

export interface Digest {
  date: string;
  rangeLabel: string;
  fixNow: number;
  connections: Direction[];
  clients: DigestClient[];
  url?: string;
}

export function appUrl(): string | undefined {
  const u = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  return u ? u.replace(/\/$/, "") : undefined;
}

const HEALTH_ORDER = { at_risk: 0, attention: 1, on_track: 2 } as const;

export function buildDigest(reports: ClientReport[], todos: Todos = {}): Digest {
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
      return {
        slug: r.client.slug, name: r.client.name, health: r.health, fixNow: shown, next, broken,
        more: mine.length - shown.length - (next ? 1 : 0),
      };
    })
    .sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || b.fixNow.length - a.fixNow.length);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TIMEZONE }).format(new Date());
  return {
    date,
    rangeLabel: RANGE_OPTIONS.find((o) => o.key === DIGEST_RANGE)!.label.toLowerCase(),
    fixNow: all.filter((d) => d.severity === "critical").length,
    connections,
    clients,
    url: appUrl(),
  };
}

/** First sentence of the action, reworded to make sense outside the page. */
function firstStep(d: Direction): string {
  const sentence = d.action.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? d.action;
  return sentence.replace(/\b(the )?(call|stale) list below\b/i, "the $2 list in Pulse").replace(/\bbelow\b/g, "in Pulse");
}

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

  for (const c of d.clients) {
    const icon = c.health === "at_risk" ? "🔴" : c.health === "attention" ? "🟠" : "✅";
    const label = c.health === "at_risk" ? "at risk" : c.health === "attention" ? "needs attention" : "on track";
    lines.push("", `${icon} *${link(`/clients/${c.slug}`, c.name)}* · ${label}`);
    if (c.broken.length) lines.push(`• ${c.broken.join(" and ")} data missing: see Connections above`);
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
        slackText: digestText(d, "slack"),
        date: d.date,
        fixNow: d.fixNow,
        url: d.url,
        clients: d.clients.map((c) => ({ name: c.name, health: c.health, fixNow: c.fixNow.map((f) => f.title), url: d.url && `${d.url}/clients/${c.slug}` })),
      });
      out.push({ label: "Webhook", ok: true, message: "Sent." });
    } catch (e) {
      out.push({ label: "Webhook", ok: false, message: errorText(e) });
    }
  }
  return out;
}

/** Build from fresh data and send. Used by the cron and by "Send test". */
export async function runDigest(creds: DigestCreds, opts: { fresh?: boolean } = {}): Promise<{ digest: Digest; results: SendResult[] }> {
  const reports = await getAllReports(DIGEST_RANGE, opts.fresh ?? true);
  const digest = buildDigest(reports, await getTodos());
  return { digest, results: await sendDigest(digest, creds) };
}
