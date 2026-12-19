import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CampaignTable, ChannelTable, Funnel, LeadsTable, Pacing, SpeedToLeadPanel, StaleTable } from "@/components/blocks";
import TrendChart from "@/components/TrendChart";
import { getTodos } from "@/lib/todos";
import { loadSettings } from "@/lib/settings";
import { getSummaries } from "@/lib/summary";
import { WeeklySummaryCard } from "@/components/WeeklySummaryCard";
import { DirectionList, HealthChip, RangeTabs, RefreshLink, Section, Skeleton, SourceBadges, StatTile } from "@/components/ui";
import { getClientReport } from "@/lib/data";
import { parseRangeKey, prettyDate, todayLocal } from "@/lib/dates";
import { change, money, num, pct } from "@/lib/format";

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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          label="Ad spend"
          value={money(T.spend, c)}
          delta={change(T.spend, P.spend)}
          upIsGood={null}
          sub={`Meta ${r.sources.meta.state === "error" ? "failing" : money(meta.spend, c)} · Google ${r.sources.google.state === "error" ? "failing" : money(google.spend, c)}`}
        />
        <StatTile
          label="Leads in GHL"
          value={num(T.ghlLeads)}
          delta={change(T.ghlLeads, P.ghlLeads)}
          sub={`The ads report ${num(T.platformLeads)}`}
        />
        <StatTile
          label="True CPL"
          value={money(T.cpl, c)}
          delta={change(T.cpl, P.cpl)}
          upIsGood={false}
          sub={`Target ${money(r.client.targets.cpl, c)}`}
        />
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
          sub={T.roas != null ? `${num(T.roas, 1)}× return on ad spend so far` : "From leads in this period, so far"}
        />
      </div>

      <WeeklySummaryCard slug={slug} summary={summaries[slug]} hasKey={!!settings.ai.apiKey} now={Date.now()} />

      <div className="grid gap-5 lg:grid-cols-12">
        <Section
          className="lg:col-span-7"
          title="Directions"
          sub={r.directions.length === 1 ? "1 thing to look at" : `${r.directions.length} things to look at, most important first`}
        >
          <DirectionList directions={r.directions} todos={await getTodos()} />
        </Section>
        <div className="space-y-5 lg:col-span-5">
          <Section title="Where leads drop off" sub="Paid leads only, from ad click to won job">
            <Funnel r={r} />
          </Section>
          <Section title="Budget pacing" sub="Projected month spend at the current daily rate">
            <Pacing r={r} />
          </Section>
          <Section title="Speed to lead" sub="Last 7 days, from GHL conversations">
            <SpeedToLeadPanel r={r} />
          </Section>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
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

      <Section title="Channels" sub="What each channel claims vs what reached GHL and turned into money">
        <ChannelTable r={r} />
      </Section>

      <Section title="Campaigns" sub="Running campaigns first, then by spend. CPL uses GHL leads matched by campaign where possible.">
        <CampaignTable r={r} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section
          title="Call list"
          sub={`Leads from the last 7 days that ${r.booking.mode === "stage" ? `haven't reached ${r.booking.stage}` : "have no appointment"}. ${r.speed ? "No reply first, then newest." : "Newest first."}`}
        >
          <LeadsTable leads={r.leadsToAction} />
        </Section>
        <Section title="Stuck deals" sub={r.booking.mode === "stage" && r.booking.stage ? `Deals at "${r.booking.stage}" or later that haven't changed stage in 14+ days, biggest first` : "Open deals that haven't changed stage in 14+ days, biggest first"}>
          <StaleTable deals={r.staleDeals} currency={c} />
        </Section>
      </div>
    </div>
  );
}
