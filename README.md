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
- **Lead handling**: for every client, how many leads are waiting for a call, how many got no
  reply at all, and how fast the rest heard back, over the last 7 days.
- **Bump client**: a ready-to-send WhatsApp nudge, plus a private link to the client's own lead
  report (no login) listing every lead still waiting on them, with Call and WhatsApp buttons.
- **Today**: one page for the day. The to-do list across every client, most important first; every
  running campaign with a call on it (pause, cut back, new ads, scale, keep…) and a link to open it
  in Ads Manager; Friday's new-ad launches; and "we're on it" updates for clients. The overview has a
  Today card with the same counts.
- **Team to-dos**: mark a direction Done or Snooze it, and assign it to someone.
- **Morning digest**: weekday-morning list of clients to bump and every client's fix-now items, by
  email or WhatsApp (through a GHL, Make.com or Zapier webhook), or Slack.
- **Weekly summary**: what changed and what to do, written by Grok or Claude with a key, or by
  Pulse itself without one.
- **Light or dark**: the switch in the header (sun, moon, screen) picks a theme or follows the
  device. It's remembered per browser and applied before the page paints.

It ships with three demo clients on sample data, so it runs before any keys are added.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. Pages: `/` (all clients) and `/clients/<slug>`.

## Connect real clients

Everything is done from **Settings** (top right):

1. **Meta Ads**: paste one system user token. Click *Test connection*.
2. **Google Ads**: paste the OAuth client ID and secret, refresh token and your MCC ID. Test.
3. **Add client**: name, Meta ad account ID, Google Ads customer ID, GHL location ID, the sub-account's GHL
   token and a target cost per lead. *Test connections* checks all three for that client before you save.

Delete the demo clients when you're done. Tokens are encrypted before they're stored and are never sent back
to the browser (only their last 4 characters are shown). Where to get each token:

### 1. Client IDs

- **Meta ad account ID**: Ads Manager › account dropdown (`act_…`).
- **Google Ads customer ID**: top right in Google Ads (`123-456-7890`).
- **GHL location ID**: sub-account › Settings › Business Profile.

### 2. Meta token (once, covers every client)

1. Business Settings › Users › **System users** › add an admin system user.
2. **Assign assets** › every client ad account (view performance is enough).
3. **Generate token** for your Meta app with the `ads_read` permission and no expiry.
4. Paste it into Settings › Meta Ads.

### 3. Google Ads (once, covers every client under your MCC)

Google Ads API access is now granted to a **Google Cloud project**, not through a developer token
from the API Center (which only issues tokens for other APIs now). So:

1. **Cloud project**: Google Cloud console › create a project › APIs & Services › enable
   *Google Ads API*, then request the access level you need on its page (Explorer is enough to start).
2. **OAuth client** in that same project: Credentials › OAuth client ID (Web app, redirect
   `https://developers.google.com/oauthplayground`). Use an *Internal* consent screen on Google
   Workspace, otherwise *External* set to *In production* (in "Testing" the token dies after 7 days).
3. **Refresh token**: OAuth Playground › settings cog › "Use your own OAuth credentials" ›
   scope `https://www.googleapis.com/auth/adwords` › authorise with a login that can see the MCC ›
   exchange code › copy the refresh token.
4. Paste the client ID, client secret, refresh token and your MCC ID into Settings › Google Ads.
   Leave *Developer token* blank unless you already have an old one.

Until Google approves the project's access request, *Test connection* will report an access error.

### 4. GoHighLevel (per sub-account)

In each sub-account: **Settings › Private Integrations › Create**, with these read-only scopes:

- `contacts.readonly`
- `opportunities.readonly`
- `calendars.readonly`
- `calendars/events.readonly`
- `conversations/message.readonly` (optional: needed for speed to lead)

Paste it into the client's GHL token field in Settings. **Test connections** shows whether the
token can read conversations.

### 5. Make attribution work

The dashboard credits a GHL lead to Meta or Google from the contact's first-touch attribution
(gclid / fbclid, UTMs, or GHL's own source such as "Facebook Lead Form"). To get CPL **per
campaign**, every ad needs the campaign ID in its URL:

- **Meta** URL parameters: `utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}`
- **Google** account-level Final URL suffix: `utm_source=google&utm_medium=cpc&utm_campaign={campaignid}`
  (and keep auto-tagging on)

Until that's in place, campaign CPL falls back to the platform's own lead count (marked `*`).

## How the directions work

All rules are in `src/lib/directions.ts`, in plain code. Change thresholds there.

**Running campaigns.** A campaign counts as running when it's switched on (Meta `ACTIVE`,
`IN_PROCESS` or `WITH_ISSUES`; Google `ENABLED`) and spent something in the last 3 days. Campaign
advice (pause, cut back, scale, fatigue, CTR, Ad Rank) only covers running campaigns, so a
campaign that's already stopped never gets "Pause it". With nothing running, ROAS, CPL trend and
pacing directions are off too, a tracking gap drops to FYI, and Pulse shows "No ads running right
now" instead. If the last-3-days check fails, the on/off status alone decides.

| Direction | Fires when |
|---|---|
| Connection failing | A Meta / Google / GHL call errors |
| No ads running | Meta or Google is connected but no campaign is running (FYI) |
| Tracking gap | Platform reports 8+ leads and under 75% reach GHL (critical under 50%; FYI while that channel's ads are off) |
| Pause campaign | A running campaign spent 2× target CPL with zero leads |
| Cut back campaign | CPL over 1.5× target after spending 3× target |
| Scale campaign | CPL under 75% of target with 6+ leads, and room to grow (Google losing 15%+ to budget, or Meta frequency under 2.5) |
| Creative fatigue | Meta frequency 3+ (warning from 3.5) |
| Weak hook | Meta link CTR under 0.8% on 5k+ impressions |
| Losing on Ad Rank | Google losing 35%+ of searches to rank |
| Call these leads | 3+ leads from the last 7 days with no appointment and still in the first stages |
| Leads with no reply | 2+ leads in the last 7 days (out of 5+) got no SMS, WhatsApp, call or DM at all (critical at 3+ or 20%+) |
| Slow first reply | Median time to first reply over 5 minutes, with 5+ leads (critical over 30 minutes) |
| No calendar bookings | Booked is counted from calendars but GHL has no appointments at all for the period (FYI; booked, show rate and cost per booking show as –) |
| Booked stage missing | The "counts as booked" stage was renamed or deleted in GHL (falls back to calendar appointments) |
| Show rate | Under target with 5+ marked appointments |
| Unmarked appointments | 30%+ of past appointments have no showed/no-show outcome |
| Stuck deals | 3+ open deals created in the last 90 days with no stage change for 14 days, counted from the "counts as booked" stage onwards (or past the first stage when booked comes from calendars). Deals in a closed stage and archive pipelines are left out (see "Which deals count") |
| Old open deals | 10+ open deals created over 90 days ago (FYI: mark them Won or Lost) |
| ROAS | Under `minRoas` over 14+ days, while ads are running |
| CPL trend | True CPL up 25%+ or down 20%+ on the previous period (needs 20+ leads in each, and ads running) |
| Budget pacing | Projected month spend over 110% or under 85% of `monthlyBudget`. Projected = this month's spend so far + the last 7 days' daily average × days left (0 when nothing is running) |
| Unattributed leads | Over 20% of leads have no source at all |

Severity sets the order: **Fix now** › **This week** › **Opportunity** › **FYI**. Client status is
"At risk" with 2+ fix-now items and "Needs attention" with any other warning.

## Team to-dos

Every direction has **Done**, **Snooze** and **Assign**:

- **Done** hides it for 3 days. If the problem is still there after that, it comes back.
- **Snooze** hides it until tomorrow or for a week.
- **Assign** puts a name on it. The name shows on the dashboard and in the digest.

Hidden items sit under "N done or snoozed" at the bottom of each list, with **Undo**. They're left
out of the fix-now count and the digest. State is kept in Redis (`pulse:todos`), or
`data/todos.json` without it.

## Lead handling and bumping clients

"Who's working their leads?" on the overview ranks clients by leads left with no reply. Each
client's page has the same numbers and a **Bump** panel. Lead handling (the call list, reply
speed, "Bump today" in the digest and the lead directions) always covers the same days as "Last 7
days": today and the 6 days before, whatever range is picked, so every place gives the same
numbers.

- **The message** is written from the numbers: how many leads came in, how many got no reply,
  the share answered within 5 minutes, and stuck deals. Edit it if you like, then **Send on
  WhatsApp** or **Copy message**.
- **Who it goes to**: set the client's contact name and WhatsApp number in Settings › the client ›
  *Who works the leads*. With a number, the message opens straight in their chat; a local number
  (starting 0) gets +44 for GBP clients and +353 for EUR clients.
- **The client's lead report** is at `/r/<link>`: no login, no Pulse menu, built for a phone.
  It shows their waiting leads (no reply first) with **Call** and **WhatsApp** buttons, how fast
  leads heard back, and deals that have gone quiet. It only shows that client's last 7 days.
- **The link** is signed with `APP_SECRET`, so it can't be guessed, and search engines are told to
  skip it. Anyone with the link can see those leads, so only send it to the client. **New link**
  replaces it and the old one stops working straight away.
- **Last opened**: next to the link, Pulse shows when the client last opened it and how often
  ("Opened 2h ago, 5 times since Fri 18 Dec"). Your team's own views (logged in) and link previews
  (WhatsApp, Slack, Facebook) don't count. Lots of opens from a client who never acts can mean the
  link was passed around: make a new one. Kept in Redis (`pulse:views`) or `data/views.json`, and
  reset by **New link**.

## Planned changes

Seasonal changes (Christmas, a client's holiday, a budget cut) are logged per client, not
hard-coded: **Planned changes** on the client's page › **Log a planned change**.

- **Lower budget**: a share of normal (e.g. 20%) from a date until "Back to normal on".
- **Ads off**: from a date until the day they come back.
- **Just a note**: anything worth knowing when reading the numbers ("New offer from Monday").

While one runs:

- The directions say it's planned and drop advice that would undo it (no "No ads running", no
  scale or pause advice, no pacing or CPL-trend alarms while ads are off). Lead replies are still
  checked as usual.
- Pulse checks it was actually done: spend still coming in while ads should be off is a "fix now";
  spend well above the planned share is a warning.
- Pacing plans the month day by day (ads off = nothing, 20% = a fifth), so "on budget" means the
  planned budget.
- The weekly summary is told about it and won't suggest turning ads back on; client updates say
  the ads are off or lowered "as planned" and pause while ads are off; the morning email lists
  them; clients with a plan aren't counted for Friday launches.

Stored in Redis (`pulse:plans`) or `data/plans.json`, the last 50 per client.

## Which deals count

GHL accounts often close deals by moving them to a stage ("Won", "Lost", "Not Qualified") instead
of setting the deal's status, and keep old imports in an archive pipeline. Pulse handles both:

- **Closed stages**: an open deal in a stage named like Lost, Closed Lost, Not Qualified,
  Unqualified, Not interested, Declined, DNC, Junk counts as lost; Won, Closed Won, Sold, Signed,
  Job completed counts as won. So they never show as stuck, in the call list or on the client's
  report. A deal sitting in a lost stage doesn't count as booked either (those stages usually come
  last in the pipeline).
- **Pipelines**: Settings › the client › *Pipelines Pulse uses*. Untick a pipeline to leave it out
  of deals, stuck deals and revenue. Until that's saved, pipelines named like an archive (Archive,
  Old CRM, Legacy, Imported, "pre Nov 2026") are left out automatically. The "counts as booked"
  pipeline is always used.

## Morning digest

On weekdays at 07:00 UTC (7am UK winter time, 8am summer) Vercel Cron calls `/api/cron/digest`
(see `vercel.json`). Hobby plans run it some time in that hour. It fetches fresh data (which also
warms the cache for the day) and sends a **Bump today** list (clients with leads from the last 7
days still waiting on them, most unanswered first, each linking to that client's Bump panel),
then client updates due today and, on Fridays, clients whose new ads aren't marked launched yet,
then each client's fix-now items, with the first step of each. On Mondays it also writes each
client's weekly summary first and adds the headlines (see Weekly summary below).

1. Add `CRON_SECRET` (any long random string) to the Vercel project and redeploy. Vercel sends it
   with each cron call; without it the route refuses to run.
2. In **Settings › Morning digest**, add one or both:
   - a **Slack incoming webhook URL** (Slack › Apps › Incoming Webhooks › pick a channel), and/or
   - an **other webhook** (a GHL workflow with an Inbound Webhook trigger, Make.com or Zapier). It
     receives JSON with `text` (WhatsApp formatting), `subject` and `html` (an email-ready copy),
     `slackText`, `date`, `fixNow`, `url`, `clients`, `bump`, `updatesDue` and `launch`. For an email, send `html` as the body with
     `subject` as the subject; for WhatsApp, forward `text`.
3. Click **Send test now**. The **Preview** page shows today's message with a "Copy for WhatsApp"
   button.

Links in the message use `APP_URL`, or the Vercel production address when that isn't set.

## Today

`/today` (first in the menu) is the day's work in one place. To-dos and ad calls use the last 30
days, the same as the morning email; lead numbers in client updates use the last 7 days.

- **To do**: every client's directions, most important first, without the per-campaign ones (those
  are in the ads list). Done, Snooze and Assign work as everywhere else.
- **Ads: make the call**: every running campaign, the ones that need action first. The call comes from
  the same directions as the rest of Pulse (Pause, Cut back, New ads, Fix ad rank, Scale). The rest
  are Keep (CPL at or under target), Watch (over target, not enough to act on yet) or Too early (spent
  under 2× target CPL or fewer than 3 leads). Pulse can only read the ad accounts, so make the change
  in Ads Manager (the link opens that campaign) or Google Ads, then click Done. Google's links can't
  open a specific account, so the account number is shown next to the link.
- **New ads: Friday**: launch day is Friday. Clients with ads running are listed, tired campaigns
  (fatigue, low click-through or Meta frequency 2.5+) first. Click **Mark launched** once their new
  ads are live; clients with no ads running are left out of the count.
- **Client updates**: a short "we're on it" WhatsApp message per client: new leads since the last
  update (by source), cost per lead, what the team has done (from the log below), what's next and
  the link to their lead report if leads are waiting on them. Edit it, then **Send on WhatsApp**
  (which marks it sent) or **Copy** and **Mark as sent**. How often is set per client in Settings ›
  the client › Who works the leads: every day, every other day (the default) or never.

**What the team has done** comes from an activity log per client: Done on a direction, Mark launched
and updates sent. Only work a client would care about goes in their update ("Paused X, it wasn't
bringing in leads", "New ads went live"); internal fixes like tracking or stuck deals don't. The log
keeps the last 80 entries per client for 90 days, in Redis (`pulse:activity`) or `data/activity.json`.

## Weekly summary

One client's last 7 complete days (to yesterday): a one-line headline, 2–4 bullets on what
changed against the week before, and 2–3 things to do this week. It sits at the top of each client
page. Who writes it depends on the keys in **Settings › Weekly summary**:

- **No key:** Pulse writes it itself from the numbers: the biggest problem (or CPL against
  target), the biggest moves against the week before, and the first step of the top directions.
  Free and instant, but it can't explain why something changed.
- **Grok (xAI key):** create a key at console.x.ai (API Keys › Create) after adding a little credit
  under Billing. X Premium and SuperGrok don't include the API. Pulse uses the newest Grok text
  model the key can list (preferring the quicker "fast" variants), or the one in **Grok model**.
  Calls go to `https://api.x.ai/v1/chat/completions` with a JSON schema, so the answer always has
  the same three parts. `XAI_BASE_URL` overrides the address (used by the tests).
- **Claude (Anthropic key):** platform.claude.com › API keys. If both keys are set, Grok writes.

1. Optionally paste a key, **Save**, then **Test connection** (this only checks the key; it costs
   nothing).
2. On a client page click **Write summary**. With an AI it takes 10–40 seconds. **Rewrite** makes a
   new one.
3. Every Monday the digest cron writes a fresh summary for every client first, then puts each
   headline and its first action in the digest. The digest Preview has a "Monday" tab to see it.
   On Mondays summaries are written even if no digest URL is set yet.

Details:

- Claude: `claude-opus-5-5` at medium effort, with structured output. Server-side fallback is on
  (`fallbacks: "default"`): if Claude declines for a policy reason, the API retries on Anthropic's
  recommended fallback model in the same call.
- What's sent: the same totals, channels, top 12 campaigns, pacing, speed to lead, pipeline counts
  and directions the page shows. No lead names, phone numbers or emails.
- Cost: a few cents per summary. The Monday run is one call per client.
- Stored in Redis (`pulse:summaries`, one field per client) or `data/summaries.json`. Only the
  latest summary per client is kept. A summary older than 8 days is marked "out of date".
- The prompt is in `src/lib/summary.ts` (`SYSTEM`). Change the tone or rules there.

## Definitions

- **Leads in GHL**: contacts created in the period (all sources). True CPL, cost per booking and
  ROAS only use leads credited to Meta or Google, and only for a platform whose spend we have
  (while Meta is failing, its leads are left out instead of making CPL look cheap).
- **Booked**: set per client in Settings › client › "Counts as booked when". Either the lead has a
  non-cancelled appointment on any GHL calendar (the default), or one of its deals in the chosen
  pipeline has reached the chosen stage (e.g. Booked, Site visit) or a later one, or is won.
- **Speed to lead**: for leads from the last 7 days (and inside the chosen date range) that are
  at least 15 minutes old, the time from the contact being created to the first outbound SMS,
  WhatsApp, call or DM in GHL conversations. Emails don't count, so an instant auto-confirmation
  can't hide a slow reply. "Team" means a call or a message sent by a user from the GHL app, not a
  workflow, campaign or the API. Needs the `conversations/message.readonly` scope.
- **Show rate**: showed ÷ (showed + no-show), for appointments that took place in the period.
- **Won revenue**: value of won opportunities belonging to leads created in the period. It keeps
  growing as those leads close, so it isn't compared with the previous period.
- **Paid ROAS**: won revenue from Meta and Google leads ÷ ad spend. Organic and unattributed wins
  are in Won revenue but not in ROAS, so the card shows both. With no valued wins from paid leads
  yet, it shows "–", not 0×.
- **Leads**: the headline count is every new contact in GHL. The tile also shows paid leads and
  their change on their own, since organic or imported contacts can swing the total.

## Where settings are kept

- Saved from the dashboard, encrypted with AES-256-GCM using `APP_SECRET`.
- **Local / any server with a disk**: `data/settings.json` (git-ignored). In local dev a random key is
  created in `data/` if `APP_SECRET` isn't set.
- **Vercel**: its disk doesn't persist, so add **Upstash Redis** from the Vercel Marketplace. It sets
  `KV_REST_API_URL` and `KV_REST_API_TOKEN`, and Pulse uses it automatically.
- Environment variables (see `.env.example`) still work and are used for anything not saved in Settings.
- In production, saving is switched off until `DASHBOARD_PASSWORD` is set, so nobody can paste tokens
  into an open page.

## Deploy

1. Push to GitHub and import the repo in Vercel.
2. Add Upstash Redis from the Vercel Marketplace (Storage tab).
3. Set `DASHBOARD_PASSWORD` (team login) and `APP_SECRET` (any long random string, keep it safe:
   changing it makes saved tokens unreadable).
4. Deploy, open **Settings** and connect everything there.

Each source (Meta, Google, GHL leads, GHL pipeline) is cached on its own, in Redis so every
server instance shares it. Data younger than `CACHE_MINUTES` (default 15) is shown as is. Older
data, up to `CACHE_STALE_HOURS` (default 3), is shown straight away and refreshed in the
background; the page says how old it is. Saving settings or "Refresh data" fetches everything fresh.

When a refresh fails (GHL rate limits, a timeout), the last good data from the past 24 hours is
shown instead, marked "couldn't refresh, data from …", and the morning email says which numbers
are older. GHL calls are retried up to 5 times with back-off, and `Retry-After` is honoured.

Switching date ranges is instant once the cache is warm:

- GHL leads and appointments are read once for a window that covers every range and its previous
  period (about 3 months) and cut down per range, so a switch never goes back to GHL. A sub-account
  with more leads in that window than Pulse reads (5,000) falls back to fetching the range itself.
- After a page loads, the other ranges are fetched in the background (one at a time, at most every
  5 minutes per client), so the next click is served from the cache.
- The clicked tab lights up at once and the numbers fade until the new range arrives, so a slow
  first switch still shows that something is happening.

## Code map

```
src/config/clients.ts     starting client list (demo clients) before anything is saved
src/lib/settings.ts       tokens + clients saved from the Settings page
src/lib/store.ts          encrypted storage: data/settings.json or Upstash Redis
src/lib/testers.ts        "Test connection" checks
src/lib/sources/          meta.ts, google.ts, ghl.ts: API calls, normalised
src/lib/demo.ts           sample data for the demo clients
src/lib/metrics.ts        joins ads ↔ GHL, builds every number on the page
src/lib/directions.ts     the rules that write the directions
src/lib/cache.ts          shared cache so pages load fast
src/lib/todos.ts          Done / Snooze / Assign on directions
src/lib/digest.ts         the morning digest (Slack, webhook)
src/lib/bump.ts           the bump message and WhatsApp links
src/lib/share.ts          signed links to each client's lead report
src/lib/summary.ts        weekly summary: Grok / Claude / built in, storage
src/lib/today.ts          Today page: the call on each running campaign, Ads Manager links
src/lib/today-data.ts     everything the Today page and the overview's Today card show
src/lib/updates.ts        client "we're on it" updates: when due, the message
src/lib/activity.ts       what the team did per client (done, launched, update sent)
src/lib/deals.ts          closed stages and archive pipelines: which deals count
src/lib/plans.ts          planned changes storage (plans-shared.ts: dates, labels, budget share)
src/lib/views.ts          when a client opened their lead report
src/app/(team)/           the team's pages, behind the login (overview, client, settings, digest)
src/app/r/[token]/        a client's own lead report, reached by its link only
src/components/           tiles, tables, funnel, charts (viz.tsx, Sparkline.tsx, TrendChart.tsx)
```
