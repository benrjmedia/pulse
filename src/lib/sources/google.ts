import { addDays } from "../dates";
import { errorText } from "../format";
import type { GoogleCreds } from "../settings";
import type { AdCampaign, AdSourceData, ClientConfig, DailyAdPoint, DateRange } from "../types";

export const GOOGLE_ADS_VERSION = process.env.GOOGLE_ADS_API_VERSION || "v26";
const VERSION = GOOGLE_ADS_VERSION;

const tokens = new Map<string, { value: string; expires: number }>();
const pendingTokens = new Map<string, Promise<string>>();

/**
 * Google Ads API access now belongs to the Cloud project of the OAuth client, so only
 * the OAuth credentials are required. A legacy developer token is still sent if set.
 */
export function googleReady(c: GoogleCreds): boolean {
  return Boolean(c.clientId && c.clientSecret && c.refreshToken);
}

export async function accessToken(creds: GoogleCreds): Promise<string> {
  const hit = tokens.get(creds.refreshToken!);
  if (hit && hit.expires > Date.now() + 60_000) return hit.value;
  // Many reports start at once: share one token request between them.
  const key = creds.refreshToken!;
  let pending = pendingTokens.get(key);
  if (!pending) {
    pending = fetchAccessToken(creds).finally(() => pendingTokens.delete(key));
    pendingTokens.set(key, pending);
  }
  return pending;
}

async function fetchAccessToken(creds: GoogleCreds): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId!,
      client_secret: creds.clientSecret!,
      refresh_token: creds.refreshToken!,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google OAuth: ${json.error_description ?? json.error ?? res.status}`);
  tokens.set(creds.refreshToken!, { value: json.access_token, expires: Date.now() + json.expires_in * 1000 });
  return json.access_token;
}

export function googleHeaders(creds: GoogleCreds, token: string): Record<string, string> {
  const login = creds.loginCustomerId?.replace(/\D/g, "");
  return {
    Authorization: `Bearer ${token}`,
    ...(creds.developerToken ? { "developer-token": creds.developerToken } : {}),
    ...(login ? { "login-customer-id": login } : {}),
    "content-type": "application/json",
  };
}

export function googleError(json: any, status: number): Error {
  const err = (Array.isArray(json) ? json[0] : json)?.error;
  const detail = err?.details?.[0]?.errors?.[0]?.message;
  return new Error(`Google Ads API: ${detail ?? err?.message ?? `HTTP ${status}`}`);
}

export async function gaql(customerId: string, query: string, creds: GoogleCreds): Promise<any[]> {
  const cid = customerId.replace(/\D/g, "");
  const res = await fetch(
    `https://googleads.googleapis.com/${VERSION}/customers/${cid}/googleAds:searchStream`,
    {
      method: "POST",
      headers: googleHeaders(creds, await accessToken(creds)),
      body: JSON.stringify({ query }),
      cache: "no-store",
    },
  );
  const json = await res.json().catch(() => null);
  if (!res.ok) throw googleError(json, res.status);
  const batches = Array.isArray(json) ? json : [json];
  return batches.flatMap((b) => b?.results ?? []);
}

const micros = (v: unknown) => (Number(v) || 0) / 1_000_000;
const share = (v: unknown) => (v == null ? undefined : Number(v));

/** Spend per campaign over the last `days` days (today included), to see what's running now. */
export async function fetchGoogleRecent(client: ClientConfig, creds: GoogleCreds, days: number, today: string): Promise<Record<string, number> | null> {
  if (!client.googleAdsCustomerId || !googleReady(creds)) return null;
  const rows = await gaql(
    client.googleAdsCustomerId,
    `SELECT campaign.id, metrics.cost_micros FROM campaign
     WHERE segments.date BETWEEN '${addDays(today, 1 - days)}' AND '${today}' AND metrics.cost_micros > 0`,
    creds,
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[String(r.campaign.id)] = (out[String(r.campaign.id)] ?? 0) + micros(r.metrics.costMicros);
  return out;
}

export async function fetchGoogle(client: ClientConfig, range: DateRange, creds: GoogleCreds): Promise<AdSourceData> {
  if (!client.googleAdsCustomerId || !googleReady(creds)) return { campaigns: [], daily: [], status: { state: "off", message: "Not connected" } };

  const during = `segments.date BETWEEN '${range.since}' AND '${range.until}'`;
  try {
    const [campaignRows, dailyRows] = await Promise.all([
      gaql(
        client.googleAdsCustomerId!,
        `SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros,
                metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions,
                metrics.search_impression_share, metrics.search_budget_lost_impression_share,
                metrics.search_rank_lost_impression_share
         FROM campaign
         WHERE ${during} AND campaign.status != 'REMOVED' AND metrics.impressions > 0`,
        creds,
      ),
      gaql(
        client.googleAdsCustomerId!,
        `SELECT segments.date, metrics.cost_micros, metrics.conversions
         FROM customer WHERE ${during}`,
        creds,
      ),
    ]);

    const campaigns: AdCampaign[] = campaignRows.map((r) => ({
      platform: "google",
      id: String(r.campaign.id),
      name: r.campaign.name,
      status: r.campaign.status,
      dailyBudget: r.campaignBudget?.amountMicros ? micros(r.campaignBudget.amountMicros) : undefined,
      spend: micros(r.metrics.costMicros),
      impressions: Number(r.metrics.impressions) || 0,
      clicks: Number(r.metrics.clicks) || 0,
      platformLeads: Number(r.metrics.conversions) || 0,
      searchImpressionShare: share(r.metrics.searchImpressionShare),
      budgetLostIS: share(r.metrics.searchBudgetLostImpressionShare),
      rankLostIS: share(r.metrics.searchRankLostImpressionShare),
    }));

    const daily: DailyAdPoint[] = dailyRows.map((r) => ({
      date: r.segments.date,
      platform: "google",
      spend: micros(r.metrics.costMicros),
      platformLeads: Number(r.metrics.conversions) || 0,
    }));

    return { campaigns, daily, status: { state: "live" } };
  } catch (e) {
    return { campaigns: [], daily: [], status: { state: "error", message: errorText(e) } };
  }
}
