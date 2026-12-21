import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CampaignTable, ChannelBars, Funnel, LeadHandling, LeadsTable, Pacing, StaleTable } from "@/components/blocks";
import { BumpPanel } from "@/components/BumpPanel";
import { cplTone, CplMeter, ToneIcon } from "@/components/viz";
import { bumpMessage, leadWork, waNumber } from "@/lib/bump";
import { reportUrl } from "@/lib/share";
import { getViews } from "@/lib/views";
import TrendChart from "@/components/TrendChart";
import { getTodos } from "@/lib/todos";
import { loadSettings } from "@/lib/settings";
import { aiProvider, getSummaries } from "@/lib/summary";
import { WeeklySummaryCard } from "@/components/WeeklySummaryCard";
import { DirectionList, HealthChip, JumpBar, RangeTabs, RefreshLink, Section, Skeleton, SourceBadges, StatTile } from "@/components/ui";
import { getClientReport } from "@/lib/data";
import { localDate, parseRangeKey, prettyDate, todayLocal } from "@/lib/dates";
import { ago, change, money, num, pct } from "@/lib/format";
import { planLabel, relevantPlans } from "@/lib/plans-shared";
import { PlansCard } from "@/components/PlansCard";

type Props = PageProps<"/clients/[slug]">;

export default function ClientPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton />}>
      <ClientView params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function ClientView({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  await connection();
  const key = parseRangeKey(sp.range);
  const [r, settings, summaries] = await Promise.all([getClientReport(slug, key, sp.fresh === "1"), loadSettings(), getSummaries()]);
  if (!r) notFound();

  const c = r.client.currency ?? "GBP";
  const T = r.totals;
  const P = r.prevTotals;
  const meta = r.channels.find((x) => x.channel === "meta")!;
  const google = r.channels.find((x) => x.channel === "google")!;
  const base = `/clients/${slug}`;
  // Charts show complete days only; today's partial numbers would look like a crash.
  const today = todayLocal();
  const days = r.daily.filter((d) => d.date < today);
  const dates = days.map((d) => d.date);
  // Signed with APP_SECRET; without it there's no link, but the rest of the page still works.
  const link = await reportUrl(r.client).catch(() => null);
  const views = (await getViews())[slug];
  const seen = views
    ? {
        tone: "good" as const,
        text: `Opened ${ago((Date.now() - views.last) / 3_600_000)}${views.count > 1 ? `, ${num(views.count)} times since ${prettyDate(localDate(views.first))}` : ""}`,
      }
    : { tone: "muted" as const, text: "Not opened yet" };
  // Lead handling is always the last 7 days, like the client's own report, whatever range is picked.
  const week = key === "7d" ? r : ((await getClientReport(slug, "7d", sp.fresh === "1")) ?? r);
  const work = leadWork(week);
  const activePlans = relevantPlans(r.plans, today).now;
  const contact = r.client.contactName?.trim().split(/\s+/)[0];

  return (
    <div className="space-y-5" data-range={key} data-range-content="">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs text-ink-2">
            <Link href={`/?range=${key}`} className="hover:text-ink hover:underline">All clients</Link> /
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight">{r.client.name}</h1>
            <HealthChip health={r.health} />
            {activePlans.map((p) => (
              <a key={p.id} href="#plans" className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs font-medium hover:bg-hover">
                <CalendarIcon /> {planLabel(p, todayLocal())}
              </a>
            ))}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
            <span>
              {prettyDate(r.range.since)} – {prettyDate(r.range.until)}, compared with {prettyDate(r.prevRange.since)} – {prettyDate(r.prevRange.until)}
            </span>
            <SourceBadges sources={r.sources} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <RefreshLink basePath={base} range={key} fetchedAt={r.fetchedAt} />
          <RangeTabs current={key} basePath={base} />
        </div>
      </div>

      <JumpBar
        items={[
          { id: "bump", label: "Leads", count: work.noReply, bad: true },
          { id: "directions", label: "Directions", count: r.directions.filter((d) => d.severity === "critical").length, bad: true },
          { id: "trends", label: "Trends" },
          { id: "channels", label: "Channels" },
          { id: "campaigns", label: "Campaigns" },
          { id: "calls", label: "Call list", count: week.leadsToAction.length },
          { id: "stuck", label: "Stuck deals", count: r.staleDeals.length },
        ]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          label="Ad spend"
          value={money(T.spend, c)}
          delta={change(T.spend, P.spend)}
          upIsGood={null}
          trend={{ values: days.map((d) => d.metaSpend + d.googleSpend), dates, format: "money", currency: c, label: "Daily ad spend" }}
          sub={`Meta ${r.sources.meta.state === "error" ? "failing" : money(meta.spend, c)} · Google ${r.sources.google.state === "error" ? "failing" : money(google.spend, c)}`}
        />
        <StatTile
          label="Leads in GHL"
          value={num(T.ghlLeads)}
          delta={change(T.ghlLeads, P.ghlLeads)}
          trend={{ values: days.map((d) => d.metaLeads + d.googleLeads + d.otherLeads), dates, format: "count", label: "Daily leads in GHL" }}
          sub={`Paid ${num(T.paidLeads)}${moved(T.paidLeads, P.paidLeads)} · the ads report ${num(T.platformLeads)}`}
        />
        <StatTile
          label="True CPL"
          value={money(T.cpl, c)}
          delta={change(T.cpl, P.cpl)}
          upIsGood={false}
          sub={
            <span className="inline-flex items-center gap-1">
              <ToneIcon tone={cplTone(T.cpl, r.client.targets.cpl)} />
              Target {money(r.client.targets.cpl, c)}
            </span>
          }
        >
          <div className="mt-2"><CplMeter cpl={T.cpl} target={r.client.targets.cpl} /></div>
        </StatTile>
        <StatTile
          label="Booked"
          value={r.bookingTracked ? num(T.booked) : "–"}
          delta={r.bookingTracked ? change(T.booked, P.booked) : null}
          sub={
            !r.bookingTracked ? "No GHL calendar bookings"
            : r.booking.mode === "stage" ? `${pct(T.bookingRate)} of leads reached ${r.booking.stage}`
            : `${pct(T.bookingRate)} of leads · ${pct(T.showRate)} show rate`
          }
        />
        <StatTile
          label="Won revenue"
          value={money(T.revenue, c)}
          sub={
            T.spend > 0
              ? T.roas != null
                ? `${money(T.paidRevenue, c)} from paid ads · paid ROAS ${num(T.roas, 1)}× (excl. organic)`
                : "Paid ROAS –: no valued wins from paid leads yet"
              : "From leads in this period, so far"
          }
        />
      </div>

      <div className="grid scroll-mt-16 grid-cols-1 gap-5 lg:grid-cols-12" id="bump">
        <Section className="lg:col-span-7" title={`Is ${r.client.name} working their leads?`} sub="Last 7 days, from GHL conversations and the pipeline">
          <LeadHandling r={week} />
        </Section>
        <Section
          className="lg:col-span-5"
          title={`Bump ${contact ?? r.client.name}`}
          sub={work.waiting ? `Send them their ${num(work.waiting)} waiting leads, with tap-to-call` : "Nothing waiting: send a well done"}
        >
          {link ? (
            <BumpPanel
              slug={slug}
              message={bumpMessage(week, link)}
              link={link}
              phone={waNumber(r.client.contactPhone, c)}
              hasContact={!!contact}
              seen={seen}
            />
          ) : (
            <p className="px-4 py-3 text-sm text-ink-2">Set APP_SECRET in the environment to make the client&apos;s lead report link.</p>
          )}
        </Section>
      </div>

      <WeeklySummaryCard slug={slug} summary={summaries[slug]} provider={aiProvider(settings.ai)} now={Date.now()} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Section
          id="directions"
          className="lg:col-span-7"
          title="Directions"
          sub={r.directions.length === 1 ? "1 thing to look at" : `${r.directions.length} things to look at, most important first`}
        >
          <DirectionList directions={r.directions} todos={await getTodos()} openFirst />
        </Section>
        <div className="space-y-5 lg:col-span-5">
          <Section id="plans" title="Planned changes" sub="Ads off, a lower budget or a note, so Pulse reads the numbers in that light">
            <PlansCard slug={slug} plans={r.plans} today={todayLocal()} />
          </Section>
          <Section title="Where leads drop off" sub="Paid leads only, from ad click to won job">
            <Funnel r={r} />
          </Section>
          <Section title="Budget pacing" sub="Projected month spend at the current daily rate">
            <Pacing r={r} />
          </Section>
        </div>
      </div>

      <div id="trends" className="grid scroll-mt-16 grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendChart
          title="Daily ad spend"
          sub="Meta and Google, complete days"
          dates={dates}
          kind="line"
          format="money"
          currency={c}
          series={[
            { key: "meta", label: "Meta", color: "var(--meta)", values: days.map((d) => d.metaSpend) },
            { key: "google", label: "Google", color: "var(--google)", values: days.map((d) => d.googleSpend) },
          ]}
        />
        <TrendChart
          title="Daily leads in GHL"
          sub="By the source GHL recorded, complete days"
          dates={dates}
          kind="stacked"
          format="count"
          series={[
            { key: "meta", label: "Meta", color: "var(--meta)", values: days.map((d) => d.metaLeads) },
            { key: "google", label: "Google", color: "var(--google)", values: days.map((d) => d.googleLeads) },
            { key: "other", label: "Organic / other", color: "var(--other)", values: days.map((d) => d.otherLeads) },
          ]}
        />
      </div>

      <Section id="channels" title="Channels" sub="What each channel claims vs what reached GHL and turned into money">
        <ChannelBars r={r} />
      </Section>

      <Section id="campaigns" title="Campaigns" sub="Running campaigns first, then by spend. CPL uses GHL leads matched by campaign where possible.">
        <CampaignTable r={r} />
      </Section>

      {/* Full width each: the call list needs room for its buttons, the stuck deals for their bars. */}
      <div className="grid grid-cols-1 gap-5">
        <Section
          id="calls"
          title="Call list"
          sub={`Leads from the last 7 days that ${week.booking.mode === "stage" ? `haven't reached ${week.booking.stage}` : "have no appointment"}. ${week.speed ? "No reply first, then newest." : "Newest first."}`}
        >
          <LeadsTable leads={week.leadsToAction} currency={c} />
        </Section>
        <Section id="stuck" title="Stuck deals" sub={r.booking.mode === "stage" && r.booking.stage ? `Deals at "${r.booking.stage}" or later that haven't changed stage in 14+ days, biggest first` : "Open deals that haven't changed stage in 14+ days, biggest first"}>
          <StaleTable deals={r.staleDeals} currency={c} />
        </Section>
      </div>
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 7h12M5.5 1.5v3M10.5 1.5v3" strokeLinecap="round" />
    </svg>
  );
}

/** " (▼19%)": the change in paid leads, so a CRM import or organic swing can't hide what the ads did. */
function moved(now: number, before: number): string {
  const d = change(now, before);
  return d == null || !before ? "" : ` (${d >= 0 ? "▲" : "▼"}${pct(Math.abs(d))})`;
}
