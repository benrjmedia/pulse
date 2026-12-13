import { errorText } from "../format";
import { createHmac } from "node:crypto";
import type { MetaCreds } from "../settings";
import type { AdCampaign, AdSourceData, ClientConfig, DailyAdPoint, DateRange } from "../types";

const VERSION = process.env.META_API_VERSION || "v27.0";

type Action = { action_type: string; value: string };

function graphUrl(path: string, params: Record<string, string>, creds: MetaCreds): URL {
  const token = creds.accessToken!;
  const url = new URL(`https://graph.facebook.com/${VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  if (creds.appSecret) {
    url.searchParams.set("appsecret_proof", createHmac("sha256", creds.appSecret).update(token).digest("hex"));
  }
  return url;
}

/** GET a single Graph API object. */
export async function graphGet(path: string, params: Record<string, string>, creds: MetaCreds): Promise<any> {
  const res = await fetch(graphUrl(path, params, creds), { cache: "no-store" });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`Meta API: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

/** GET a Graph API edge and follow paging.next (capped). */
export async function graphList(path: string, params: Record<string, string>, creds: MetaCreds): Promise<any[]> {
  const url = graphUrl(path, params, creds);

  const rows: any[] = [];
  let next: string | undefined = url.toString();
  for (let page = 0; next && page < 25; page++) {
    const res: Response = await fetch(next, { cache: "no-store" });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      throw new Error(`Meta API: ${json.error?.message ?? `HTTP ${res.status}`}`);
    }
    rows.push(...(json.data ?? []));
    next = json.paging?.next;
  }
  return rows;
}

function leadsFrom(actions: Action[] | undefined, types?: string[]): number {
  if (!actions?.length) return 0;
  const byType = new Map(actions.map((a) => [a.action_type, Number(a.value) || 0]));
  if (types?.length) return types.reduce((s, t) => s + (byType.get(t) ?? 0), 0);
  if (byType.has("lead")) return byType.get("lead")!;
  return (
    (byType.get("onsite_conversion.lead_grouped") ?? 0) +
    (byType.get("offsite_conversion.fb_pixel_lead") ?? 0)
  );
}

export const metaAccount = (id: string) => (id.startsWith("act_") ? id : `act_${id.trim()}`);

export async function fetchMeta(client: ClientConfig, range: DateRange, creds: MetaCreds): Promise<AdSourceData> {
  if (!client.metaAdAccountId || !creds.accessToken) {
    return { campaigns: [], daily: [], status: { state: "off", message: "Not connected" } };
  }
  const account = metaAccount(client.metaAdAccountId);
  const time_range = JSON.stringify({ since: range.since, until: range.until });
  const types = client.metaLeadActionTypes;

  try {
    const [insights, campaigns, daily] = await Promise.all([
      graphList(`${account}/insights`, {
        level: "campaign",
        fields: "campaign_id,campaign_name,spend,impressions,inline_link_clicks,frequency,actions",
        time_range,
        limit: "200",
      }, creds),
      graphList(`${account}/campaigns`, {
        fields: "id,name,effective_status,daily_budget",
        limit: "200",
      }, creds),
      graphList(`${account}/insights`, {
        level: "account",
        fields: "spend,actions",
        time_range,
        time_increment: "1",
        limit: "100",
      }, creds),
    ]);

    const meta = new Map(campaigns.map((c: any) => [String(c.id), c]));
    const rows: AdCampaign[] = insights.map((r: any) => {
      const c = meta.get(String(r.campaign_id));
      return {
        platform: "meta",
        id: String(r.campaign_id),
        name: r.campaign_name,
        status: c?.effective_status ?? "UNKNOWN",
        // Meta budgets are in the currency's minor unit (pence, cents).
        dailyBudget: c?.daily_budget ? Number(c.daily_budget) / 100 : undefined,
        spend: Number(r.spend) || 0,
        impressions: Number(r.impressions) || 0,
        clicks: Number(r.inline_link_clicks) || 0,
        platformLeads: leadsFrom(r.actions, types),
        frequency: r.frequency ? Number(r.frequency) : undefined,
      };
    });

    const points: DailyAdPoint[] = daily.map((d: any) => ({
      date: d.date_start,
      platform: "meta",
      spend: Number(d.spend) || 0,
      platformLeads: leadsFrom(d.actions, types),
    }));

    return { campaigns: rows, daily: points, status: { state: "live" } };
  } catch (e) {
    return { campaigns: [], daily: [], status: { state: "error", message: errorText(e) } };
  }
}
