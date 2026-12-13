# Pulse: Ads × GHL

An internal dashboard that joins **Meta Ads** and **Google Ads** spend with what actually
happened in **GoHighLevel** (leads, bookings, shows, won deals), then tells the team what to do
about it.

- **True CPL**: spend ÷ leads that really landed in GHL, not what Ads Manager claims.
- **Tracking gaps**: "Meta says 123 leads, GHL got 65".
- **Funnel**: ads report → leads in GHL → booked → showed → won, with revenue and ROAS.
- **Directions**: a ranked to-do list per client and across all clients ("Pause X", "Scale Y by
  25%", "Call these 14 leads", "Fix show rate"), each with the numbers behind it and the exact action.
- **Call list** of recent unbooked leads and **stuck deals** list, straight from GHL.

It ships with three demo clients on sample data, so it runs before any keys are added.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. Pages: `/` (all clients) and `/clients/<slug>`.

## Connect real clients

### 1. Add the client

Edit `src/config/clients.ts` (or set `CLIENTS_JSON`, no code change needed):

```ts
{
  slug: "acme-electrical",
  name: "Acme Electrical",
  metaAdAccountId: "act_1234567890",
  googleAdsCustomerId: "123-456-7890",
  ghlLocationId: "AbCdEfGhIjKlMnOp",
  targets: { cpl: 40, monthlyBudget: 3000, bookingRate: 0.4, showRate: 0.7, minRoas: 4 },
}
```

Remove `demo: true` from any client you connect. A client can have any mix of the three sources;
missing ones show as "Not connected".

### 2. Meta token (once, covers every client)

1. Business Settings › Users › **System users** › add an admin system user.
2. **Assign assets** › every client ad account (view performance is enough).
3. **Generate token** for your Meta app with the `ads_read` permission and no expiry.
4. Put it in `META_ACCESS_TOKEN`.

### 3. Google Ads (once, covers every client under your MCC)

1. **Developer token**: MCC › Tools › API Center (basic access is fine).
2. **OAuth client**: Google Cloud console › APIs & Services › enable *Google Ads API* ›
   Credentials › OAuth client ID (Web app, redirect `https://developers.google.com/oauthplayground`).
3. **Refresh token**: OAuth Playground › settings cog › "Use your own OAuth credentials" ›
   scope `https://www.googleapis.com/auth/adwords` › authorise with a login that can see the MCC ›
   exchange code › copy the refresh token.
4. Fill `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`,
   `GOOGLE_ADS_REFRESH_TOKEN` and `GOOGLE_ADS_LOGIN_CUSTOMER_ID` (the MCC id).

### 4. GoHighLevel (per sub-account)

In each sub-account: **Settings › Private Integrations › Create**, with these read-only scopes:

- `contacts.readonly`
- `opportunities.readonly`
- `calendars.readonly`
- `calendars/events.readonly`

Save the token as `GHL_TOKEN_<SLUG>`, for example `GHL_TOKEN_ACME_ELECTRICAL`.
The location ID is under Settings › Business Profile.

### 5. Make attribution work

The dashboard credits a GHL lead to Meta or Google from the contact's first-touch attribution
(gclid / fbclid, UTMs, or GHL's own source such as "Facebook Lead Form"). To get CPL **per
campaign**, every ad needs the campaign ID in its URL:

- **Meta** URL parameters: `utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}`
- **Google** tracking template: `{lpurl}?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}`
  (and keep auto-tagging on)

Until that's in place, campaign CPL falls back to the platform's own lead count (marked `*`).

## How the directions work

All rules are in `src/lib/directions.ts`, in plain code. Change thresholds there.

| Direction | Fires when |
|---|---|
| Connection failing | A Meta / Google / GHL call errors |
| Tracking gap | Platform reports 8+ leads and under 75% reach GHL (critical under 50%) |
| Pause campaign | Spent 2× target CPL with zero leads |
| Cut back campaign | CPL over 1.5× target after spending 3× target |
| Scale campaign | CPL under 75% of target with 6+ leads, and room to grow (Google losing 15%+ to budget, or Meta frequency under 2.5) |
| Creative fatigue | Meta frequency 3+ (warning from 3.5) |
| Weak hook | Meta link CTR under 0.8% on 5k+ impressions |
| Losing on Ad Rank | Google losing 35%+ of searches to rank |
| Call these leads | 3+ leads from the last 7 days with no appointment and still in the first stages |
| Show rate | Under target with 5+ marked appointments |
| Unmarked appointments | 30%+ of past appointments have no showed/no-show outcome |
| Stuck deals | 3+ booked/quoted/valued deals with no stage change for 14 days |
| ROAS | Under `minRoas` over 14+ days |
| CPL trend | True CPL up 25%+ or down 20%+ on the previous period (needs 20+ leads in each) |
| Budget pacing | Projected month spend over 110% or under 85% of `monthlyBudget` |
| Unattributed leads | Over 20% of leads have no source at all |

Severity sets the order: **Fix now** › **This week** › **Opportunity** › **FYI**. Client status is
"At risk" with 2+ fix-now items and "Needs attention" with any other warning.

## Definitions

- **Leads in GHL**: contacts created in the period (all sources). True CPL, cost per booking and
  ROAS only use leads credited to Meta or Google.
- **Booked**: the lead has a non-cancelled appointment on any calendar.
- **Show rate**: showed ÷ (showed + no-show), for appointments that took place in the period.
- **Won revenue**: value of won opportunities belonging to leads created in the period. It keeps
  growing as those leads close, so it isn't compared with the previous period.

## Deploy

Push to GitHub, import the repo in Vercel, add the variables from `.env.example` and set
`DASHBOARD_PASSWORD` so the team logs in. Data is cached for `CACHE_MINUTES` (default 10);
"Refresh data" on any page skips the cache.

## Code map

```
src/config/clients.ts     clients, IDs and targets
src/lib/sources/          meta.ts, google.ts, ghl.ts: API calls, normalised
src/lib/demo.ts           sample data for the demo clients
src/lib/metrics.ts        joins ads ↔ GHL, builds every number on the page
src/lib/directions.ts     the rules that write the directions
src/app/                  pages (overview + client)
src/components/           tiles, tables, funnel, chart
```
