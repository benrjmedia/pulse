import { errorText } from "../format";
import type { AdCampaign, AdSourceData, ClientConfig, DailyAdPoint, DateRange } from "../types";

const VERSION = process.env.GOOGLE_ADS_API_VERSION || "v26";

let cachedToken: { value: string; expires: number } | null = null;

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_ADS_CLIENT_ID!,
      client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google OAuth: ${json.error_description ?? json.error ?? res.status}`);
  cachedToken = { value: json.access_token, expires: Date.now() + json.expires_in * 1000 };
  return cachedToken.value;
}

async function gaql(customerId: string, query: string): Promise<any[]> {
  const cid = customerId.replace(/-/g, "");
  const login = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, "");
  const res = await fetch(
    `https://googleads.googleapis.com/${VERSION}/customers/${cid}/googleAds:searchStream`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN!,
        ...(login ? { "login-customer-id": login } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify({ query }),
      cache: "no-store",
    },
  );
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (Array.isArray(json) ? json[0] : json)?.error;
    const detail = err?.details?.[0]?.errors?.[0]?.message;
    throw new Error(`Google Ads API: ${detail ?? err?.message ?? `HTTP ${res.status}`}`);
  }
  const batches = Array.isArray(json) ? json : [json];
  return batches.flatMap((b) => b?.results ?? []);
}

const micros = (v: unknown) => (Number(v) || 0) / 1_000_000;
const share = (v: unknown) => (v == null ? undefined : Number(v));

export async function fetchGoogle(client: ClientConfig, range: DateRange): Promise<AdSourceData> {
  const ready =
    client.googleAdsCustomerId &&
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN &&
    process.env.GOOGLE_ADS_CLIENT_ID &&
    process.env.GOOGLE_ADS_CLIENT_SECRET &&
    process.env.GOOGLE_ADS_REFRESH_TOKEN;
  if (!ready) return { campaigns: [], daily: [], status: { state: "off", message: "Not connected" } };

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
      ),
      gaql(
        client.googleAdsCustomerId!,
        `SELECT segments.date, metrics.cost_micros, metrics.conversions
         FROM customer WHERE ${during}`,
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
